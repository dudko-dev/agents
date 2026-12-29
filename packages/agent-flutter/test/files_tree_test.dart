// The files panel's tree: folders with their count and size, names cut in the middle, a preview
// right under its row, the "⋯" of the head, and nothing jumping - the geometry is read frame by
// frame while folders and previews open and close.

import 'dart:convert';
import 'dart:math' as math;

import 'package:archive/archive.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

const frame = Duration(milliseconds: 16);

Finder row(String path) => find.byKey(ValueKey('files-row-$path'));
Finder folder(String path) => find.byKey(ValueKey('files-folder-$path'));
Finder preview(String path) => find.byKey(ValueKey('file-preview-$path'));
final rows = find.byWidgetPredicate(
  (w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('files-row-'),
);

double top(WidgetTester tester, Finder f) => tester.getTopLeft(f).dy;

/// A workspace of [files]; each written a second after the one before.
Future<WorkspaceFiles> workspace(
  WidgetTester tester,
  Map<String, String> files, {
  Future<void> Function(String, List<int>, String)? save,
}) async {
  var at = 1000;
  final vfs = VirtualFileSystem(now: () => at += 1000);
  late WorkspaceFiles out;
  await tester.runAsync(() async {
    for (final e in files.entries) {
      await vfs.write(e.key, e.value);
    }
    out = WorkspaceFiles(
      vfs,
      save: save == null ? null : (name, bytes, type) => save(name, bytes, type),
    );
    await out.refresh();
  });
  addTearDown(out.dispose);
  return out;
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 2; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pumpAndSettle();
  }
}

Future<void> pumpPanel(
  WidgetTester tester,
  Widget panel, {
  Size size = const Size(360, 700),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(home: Scaffold(body: panel)));
  await settle(tester);
}

Future<List<double>> sample(WidgetTester tester, double Function() read, {int frames = 24}) async {
  final out = [read()];
  for (var i = 0; i < frames; i++) {
    await tester.pump(frame);
    out.add(read());
  }
  return out;
}

/// It moves one way only, and no frame takes more than [share] of the whole way.
void expectSmooth(List<double> values, {double share = 0.4, String? reason}) {
  final whole = (values.last - values.first).abs();
  expect(whole, greaterThan(8), reason: '${reason ?? ''} something moved: $values');
  final sign = (values.last - values.first).sign;
  for (var i = 1; i < values.length; i++) {
    final step = values[i] - values[i - 1];
    expect(step.abs(), lessThanOrEqualTo(whole * share), reason: '${reason ?? ''} $values');
    expect(step * sign, greaterThanOrEqualTo(-0.5), reason: '${reason ?? ''} $values');
  }
}

const some = <String, String>{
  '/notes/a.md': '# A\n\nfirst\n\nsecond\n\nthird',
  '/notes/b.md': '# B',
  '/reports/2026/december/summary.md': '# Summary',
  '/reports/short.md': '# Short',
  '/r.csv': 'a,b\n1,2\n',
  '/z.txt': 'one\ntwo\nthree\nfour\nfive\nsix',
};

/// Many files: a folder of the old ones, one of the new ones, and some in the root.
Map<String, String> many() => {
  for (var i = 0; i < 14; i++) '/old/o-${'$i'.padLeft(2, '0')}.txt': 'x',
  for (var i = 0; i < 20; i++) '/root-${'$i'.padLeft(2, '0')}.txt': 'line\n' * 5,
  '/new/n.txt': 'newest',
};

void main() {
  test('the tree: folders in name order, counts and sizes of everything under them', () {
    VirtualFileInfo info(String path, int size, int at) => VirtualFileInfo(
      path: path,
      encoding: 'utf-8',
      mimeType: 'text/plain',
      size: size,
      updatedAt: at,
    );
    final tree = fileTreeOf([
      info('/__proto__/constructor', 1, 1),
      info('/a', 2, 2),
      info('/a/b', 3, 3),
      info('/a/c/d.txt', 4, 4),
      info('/z.txt', 5, 5),
    ]);
    expect(tree.folders.map((f) => f.name), ['__proto__', 'a']);
    expect(tree.files.map((f) => f.path), ['/a', '/z.txt']);
    final a = tree.folders[1];
    expect((a.path, a.count, a.size, a.updatedAt), ('/a', 2, 7, 4));
    expect(a.folders.single.path, '/a/c');
    expect(foldersOfPath('/a/c/d.txt'), ['/a', '/a/c']);
    expect(foldersOfPath('/z.txt'), isEmpty);
    // A few files: all open. Many: the folder of the newest, and what holds it.
    expect(initialOpenFolders(tree), {'/__proto__', '/a', '/a/c'});
    expect(initialOpenFolders(tree, few: 1), {'/a', '/a/c'});
  });

  testWidgets('rows show names, folders their count and size; root files stand alone', (
    tester,
  ) async {
    final files = await workspace(tester, some);
    await pumpPanel(tester, FilesPanel(files: files));
    expect(folder('/notes'), findsOneWidget);
    expect(folder('/reports'), findsOneWidget);
    expect(folder('/reports/2026/december'), findsOneWidget);
    // Nested folders are indented further.
    double nameStart(Finder f) =>
        tester.getTopLeft(find.descendant(of: f, matching: find.byType(MiddleEllipsis))).dx;
    expect(nameStart(folder('/reports/2026')), greaterThan(nameStart(folder('/reports'))));
    expect(find.descendant(of: row('/notes/a.md'), matching: find.text('a.md')), findsOneWidget);
    expect(find.text('/notes/a.md'), findsNothing);
    expect(
      find.descendant(of: folder('/notes'), matching: find.textContaining('2 · ')),
      findsOneWidget,
    );
    // The full path is in the tooltip.
    expect(
      find.ancestor(
        of: row('/notes/a.md'),
        matching: find.byWidgetPredicate((w) => w is Tooltip && w.message == '/notes/a.md'),
      ),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('a long name is one line, cut in the middle: the extension stays', (tester) async {
    final long = '248996433_1266512058437124_3371268934316237177_n.md';
    final files = await workspace(tester, {'/attachments/$long': 'x', '/b.md': 'y'});
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(300, 600));
    final shown = tester.widget<Text>(
      find.descendant(of: row('/attachments/$long'), matching: find.byType(Text)).first,
    );
    expect(shown.data, contains('…'));
    expect(shown.data, endsWith('.md'));
    expect(shown.data, startsWith('24'));
    // In the tree the name is in the chat's own font, as on the web.
    expect(shown.style?.fontSize, 13);
    expect(shown.style?.fontFamily, isNot(contains('mono')));
    // The icons keep one size beside a long name and a short one.
    final icons = find.descendant(of: rows, matching: find.byType(AwrIcon));
    expect({for (final e in icons.evaluate()) tester.getSize(find.byWidget(e.widget))}.length, 1);
  });

  testWidgets('few files start open; with many, only the newest folder', (tester) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files));
    expect(row('/new/n.txt'), findsOneWidget);
    expect(row('/old/o-00.txt'), findsNothing);
    expect(folder('/old'), findsOneWidget);
  });

  testWidgets('a folder closes and opens: what is below slides, frame by frame', (tester) async {
    final files = await workspace(tester, some);
    await pumpPanel(tester, FilesPanel(files: files));
    double below() => top(tester, row('/r.csv'));
    await tester.tap(folder('/notes'));
    final closing = await sample(tester, below);
    expectSmooth(closing, reason: 'closing');
    await tester.pumpAndSettle();
    expect(row('/notes/a.md'), findsNothing);
    await tester.tap(folder('/notes'));
    final opening = await sample(tester, below);
    expectSmooth(opening, reason: 'opening');
    // Pressed again half-way: it goes back from where it is.
    await tester.tap(folder('/notes'));
    await tester.pump();
    await tester.pump(frame * 4);
    final half = below();
    await tester.tap(folder('/notes'));
    await tester.pump(frame);
    expect((below() - half).abs(), lessThan(20), reason: 'no leap back');
    await tester.pumpAndSettle();
  });

  testWidgets('a preview opens right under its row, which is brought into view', (tester) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 560));
    final scroll = find.descendant(of: find.byType(FilesList), matching: find.byType(Scrollable));
    await tester.scrollUntilVisible(row('/root-12.txt'), 120, scrollable: scroll.first);
    await tester.pumpAndSettle();
    await tester.tap(row('/root-12.txt'));
    await settle(tester);
    final list = tester.getRect(find.byType(FilesList));
    final at = tester.getRect(row('/root-12.txt'));
    final shown = tester.getRect(preview('/root-12.txt'));
    expect(shown.top - at.bottom, inInclusiveRange(0, 12));
    expect(at.top, greaterThanOrEqualTo(list.top - 0.5));
    expect(shown.top + 40, lessThan(list.bottom), reason: 'its start is in view');
  });

  testWidgets('a preview grows frame by frame; opening another one does not move the clicked '
      'row', (tester) async {
    final files = await workspace(tester, some);
    // Tall enough for the search field and both previews, so that nothing needs scrolling to.
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 960));
    await tester.tap(row('/notes/a.md'));
    final growing = await sample(tester, () => top(tester, row('/r.csv')), frames: 30);
    expectSmooth(growing, reason: 'a row under a preview');
    await tester.pumpAndSettle();
    expect(preview('/notes/a.md'), findsOneWidget);
    // Another file, below the open preview: it stays under the pointer while the first closes,
    // though the list is too short to scroll there - the room above is kept until the pointer
    // leaves.
    final held = top(tester, row('/r.csv'));
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: tester.getCenter(row('/r.csv')));
    addTearDown(mouse.removePointer);
    await tester.tap(row('/r.csv'));
    final ys = await sample(tester, () => top(tester, row('/r.csv')), frames: 30);
    await settle(tester);
    for (final y in ys) {
      expect(y, moreOrLessEquals(held, epsilon: 1), reason: '$ys');
    }
    expect(top(tester, row('/r.csv')), moreOrLessEquals(held, epsilon: 1));
    expect(preview('/notes/a.md'), findsNothing);
    expect(preview('/r.csv'), findsOneWidget);
    await mouse.moveTo(const Offset(500, 850));
    final back = await sample(tester, () => top(tester, row('/r.csv')), frames: 30);
    expectSmooth(back, reason: 'the room given back');
    // Closed again: the height goes frame by frame.
    double under() => top(tester, row('/z.txt'));
    await tester.tap(find.byTooltip('Close the preview'));
    final closing = await sample(tester, under);
    expectSmooth(closing, reason: 'closing');
    await tester.pumpAndSettle();
    expect(preview('/r.csv'), findsNothing);
  });

  testWidgets('a panel on its own keeps and gives back what is open', (tester) async {
    final files = await workspace(tester, some);
    final told = <Map<String, bool>>[];
    await pumpPanel(
      tester,
      FilesPanel(files: files, openFolders: const {'/notes': false}, onOpenFoldersChange: told.add),
    );
    expect(row('/notes/a.md'), findsNothing);
    expect(told, isEmpty);
    await tester.tap(folder('/notes'));
    await tester.pumpAndSettle();
    expect(row('/notes/a.md'), findsOneWidget);
    expect(told.last, {'/notes': true});
  });

  testWidgets('the last row in view: its preview is brought into view, pointer gone or not', (
    tester,
  ) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 500));
    final viewport = tester.getRect(find.byType(CustomScrollView));
    final below = rows
        .evaluate()
        .map((e) => find.byWidget(e.widget))
        .lastWhere((f) => tester.getRect(f).bottom <= viewport.bottom);
    final name = (tester.widget(below).key! as ValueKey<String>).value.substring(10);
    final was = top(tester, row(name));
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: tester.getCenter(row(name)));
    addTearDown(mouse.removePointer);
    await tester.tap(row(name));
    await tester.pump(frame);
    await mouse.moveTo(const Offset(-10, -10));
    await settle(tester);
    final box = tester.getRect(preview(name));
    expect(top(tester, row(name)), lessThan(was));
    expect(box.top, greaterThan(tester.getRect(row(name)).bottom - 1));
    expect(math.min(box.height, 160), lessThanOrEqualTo(viewport.bottom - box.top + 1));
  });

  testWidgets('reduce motion: a folder and a preview are there at once', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(
      disableAnimations: true,
    );
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    final files = await workspace(tester, some);
    await pumpPanel(tester, FilesPanel(files: files));
    final before = top(tester, row('/r.csv'));
    await tester.tap(folder('/notes'));
    await tester.pump();
    await tester.pump(frame);
    final closed = top(tester, row('/r.csv'));
    expect(closed, lessThan(before - 40));
    await tester.pump(frame * 10);
    expect(top(tester, row('/r.csv')), closed);
  });

  testWidgets('keys and a screen reader: a folder says whether it is open', (tester) async {
    final semantics = tester.ensureSemantics();
    final files = await workspace(tester, some);
    await pumpPanel(tester, FilesPanel(files: files));
    final node = find.bySemanticsLabel(RegExp(r'^notes, Files: 2, '));
    expect(tester.getSemantics(node), isSemantics(isButton: true, isExpanded: true));
    Focus.of(
      tester.element(find.descendant(of: folder('/notes'), matching: find.byType(Row))),
    ).requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
    await tester.pumpAndSettle();
    expect(row('/notes/a.md'), findsNothing);
    expect(tester.getSemantics(node), isSemantics(isExpanded: false));
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.pumpAndSettle();
    expect(row('/notes/a.md'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(row('/notes/a.md'), findsNothing);
    // A row says the whole path.
    expect(find.bySemanticsLabel(RegExp('^/reports/short\\.md')), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('right to left: folders turn and indent the other way', (tester) async {
    final files = await workspace(tester, some);
    await pumpPanel(
      tester,
      Directionality(
        textDirection: TextDirection.rtl,
        child: FilesPanel(files: files),
      ),
    );
    double nameEnd(Finder f) =>
        tester.getTopRight(find.descendant(of: f, matching: find.byType(MiddleEllipsis))).dx;
    expect(nameEnd(folder('/reports/2026')), lessThan(nameEnd(folder('/reports'))));
    expect(tester.takeException(), isNull);
  });

  testWidgets('names from anywhere are only text', (tester) async {
    final deep = 'x' * 300;
    final files = await workspace(tester, {
      '/__proto__/toString': 'a',
      '/constructor': 'b',
      '/same': 'c',
      '/same/inner.txt': 'd',
      '/$deep/$deep.txt': 'e',
      '/**bold**/<b>.txt': 'f',
    });
    await pumpPanel(tester, FilesPanel(files: files));
    expect(folder('/__proto__'), findsOneWidget);
    expect(folder('/same'), findsOneWidget);
    expect(row('/same'), findsOneWidget);
    expect(folder('/**bold**'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('hundreds of files: only what is in view is built', (tester) async {
    final files = await workspace(tester, {
      for (var i = 0; i < 600; i++) '/f${i % 3}/n-${'$i'.padLeft(3, '0')}.txt': 'x',
    });
    final view = FilesViewState(openFolders: {'/f0': true, '/f1': true, '/f2': true});
    addTearDown(view.dispose);
    await pumpPanel(tester, FilesPanel(files: files, view: view));
    expect(rows.evaluate().length, lessThan(40));
    await tester.fling(find.byType(FilesList), const Offset(0, -3000), 8000);
    await tester.pumpAndSettle();
    expect(rows.evaluate().length, inInclusiveRange(1, 60));
    expect(tester.takeException(), isNull);
  });

  testWidgets('a file added opens its folder and comes into view', (tester) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 560));
    await tester.runAsync(() => files.vfs.write('/old/zz-added.txt', 'late'));
    await settle(tester);
    expect(row('/old/zz-added.txt'), findsOneWidget);
    final list = tester.getRect(find.byType(FilesList));
    expect(list.overlaps(tester.getRect(row('/old/zz-added.txt'))), isTrue);
  });

  // An agent writing files must not take the list away from a person who is at it.
  Future<void> writeFive(WidgetTester tester, WorkspaceFiles files, Finder held) async {
    final y = top(tester, held);
    var farthest = 0.0;
    for (var n = 0; n < 5; n++) {
      // Each in a folder above the held row, one of them new.
      final path = n == 2 ? '/early/e.txt' : '/old/zz-$n.txt';
      await tester.runAsync(() async {
        await files.vfs.write(path, 'late');
        await Future<void>.delayed(const Duration(milliseconds: 20));
      });
      for (var i = 0; i < 18; i++) {
        await tester.pump(frame);
        farthest = math.max(farthest, (top(tester, held) - y).abs());
      }
    }
    await settle(tester);
    expect(farthest, lessThan(1), reason: 'the held row moved');
    expect((top(tester, held) - y).abs(), lessThan(1));
    // And the new files are there, above: folders opened, nothing scrolled to them.
    await tester.drag(find.byType(CustomScrollView), const Offset(0, 4000));
    await settle(tester);
    expect(folder('/early'), findsOneWidget);
    expect(row('/early/e.txt'), findsOneWidget);
  }

  testWidgets('files that come while a preview is open: the open row stays, frame by frame', (
    tester,
  ) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 560));
    await tester.tap(row('/root-02.txt'));
    await settle(tester);
    expect(preview('/root-02.txt'), findsOneWidget);
    await writeFive(tester, files, row('/root-02.txt'));
  });

  testWidgets('files that come while the pointer is over the list: what is in view stays', (
    tester,
  ) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 560));
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: const Offset(700, 700));
    addTearDown(mouse.removePointer);
    await mouse.moveTo(tester.getCenter(row('/root-02.txt')));
    await tester.pump();
    // No preview: the first row in view is the one held.
    await writeFive(tester, files, folder('/new'));
  });

  testWidgets('files that come after the person scrolled: what is in view stays', (tester) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 560));
    await tester.drag(find.byType(CustomScrollView), const Offset(0, -200));
    await settle(tester);
    await writeFive(tester, files, row('/root-09.txt'));
  });

  testWidgets('a file removed by itself leaves the open row where it is', (tester) async {
    final files = await workspace(tester, many());
    await pumpPanel(tester, FilesPanel(files: files), size: const Size(360, 560));
    await tester.tap(row('/root-04.txt'));
    await settle(tester);
    final y = top(tester, row('/root-04.txt'));
    await tester.runAsync(() async {
      await files.vfs.delete('/root-01.txt');
      await Future<void>.delayed(const Duration(milliseconds: 20));
    });
    for (var i = 0; i < 24; i++) {
      await tester.pump(frame);
      expect((top(tester, row('/root-04.txt')) - y).abs(), lessThan(1));
    }
    expect(row('/root-01.txt'), findsNothing);
  });

  testWidgets('"Show in Files" goes to its file, a preview open or not', (tester) async {
    final files = await workspace(tester, many());
    var asked = (null as String?, 0);
    late StateSetter ask;
    await pumpPanel(
      tester,
      StatefulBuilder(
        builder: (context, set) {
          ask = set;
          return FilesPanel(files: files, initialPath: asked.$1, openRequest: asked.$2);
        },
      ),
      size: const Size(360, 560),
    );
    await tester.tap(row('/root-02.txt'));
    await settle(tester);
    ask(() => asked = ('/old/o-03.txt', 1));
    await settle(tester);
    expect(preview('/old/o-03.txt'), findsOneWidget);
    final list = tester.getRect(find.byType(FilesList));
    expect(list.contains(tester.getCenter(row('/old/o-03.txt'))), isTrue);
  });

  testWidgets('"⋯": download all is one zip; delete all asks first', (tester) async {
    final saved = <(String, List<int>, String)>[];
    final files = await workspace(
      tester,
      some,
      save: (name, bytes, type) async => saved.add((name, bytes, type)),
    );
    await pumpPanel(tester, FilesPanel(files: files));
    await tester.tap(find.byKey(const ValueKey('files-more')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('files-download-all')));
    await settle(tester);
    expect(saved.single.$1, matches(r'^agent-files-\d{4}-\d\d-\d\d\.zip$'));
    expect(saved.single.$3, 'application/zip');
    final zip = ZipDecoder().decodeBytes(saved.single.$2);
    expect(zip.files.map((f) => f.name).toSet(), {for (final p in some.keys) p.substring(1)});
    expect(utf8.decode(zip.findFile('r.csv')!.content as List<int>), some['/r.csv']);

    Future<void> ask() async {
      await tester.tap(find.byKey(const ValueKey('files-more')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('files-delete-all-item')));
      await tester.pumpAndSettle();
      expect(
        find.text('Delete all files from this device? This cannot be undone.'),
        findsOneWidget,
      );
    }

    await ask();
    await tester.tap(find.text('Cancel'));
    await settle(tester);
    expect(files.files, hasLength(some.length));
    await ask();
    await tester.tap(find.byKey(const ValueKey('files-delete-all-yes')));
    await settle(tester);
    expect(files.files, isEmpty);
    expect(find.textContaining('No files yet.'), findsOneWidget);
    // Nothing to download or delete: no "⋯".
    expect(find.byKey(const ValueKey('files-more')), findsNothing);
  });

  testWidgets('a host keeps the flat list, and takes the menu and the note away', (tester) async {
    final files = await workspace(tester, some);
    await pumpPanel(
      tester,
      FilesPanel(files: files, folders: false, showMenu: false, showNote: false),
    );
    expect(folder('/notes'), findsNothing);
    expect(
      find.descendant(of: row('/notes/a.md'), matching: find.text('/notes/a.md')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('files-more')), findsNothing);
    expect(find.textContaining('stay on this device'), findsNothing);
  });

  testWidgets('the chat passes them on: what is open outlasts the panel', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final vfs = VirtualFileSystem();
    await tester.runAsync(() => vfs.write('/notes/a.md', 'x'));
    final told = <Map<String, bool>>[];
    final controller = FakeController();
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(
            controller: controller,
            files: vfs,
            defaultFilesOpen: true,
            onOpenFoldersChange: told.add,
          ),
        ),
      ),
    );
    await settle(tester);
    await tester.tap(folder('/notes'));
    await settle(tester);
    expect(told.last, {'/notes': false});
    await tester.tap(find.byKey(const ValueKey('files-open')));
    await settle(tester);
    expect(find.byType(FilesPanel), findsNothing);
    await tester.tap(find.byKey(const ValueKey('files-open')));
    await settle(tester);
    expect(folder('/notes'), findsOneWidget);
    expect(row('/notes/a.md'), findsNothing);
  });
}
