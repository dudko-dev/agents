// Every overlay of the chat at a phone's and a desktop's width (320, 390, 1280, 2000 px): a menu is
// as wide as its rows (`.awr-menu`: `position: fixed`, so the browser shrinks it to its content,
// at least 220 px and at most the window less 16), anchored to its chip, never the window's width;
// a dialog stops at the web's width (the model picker's 720 x 760 - the app's `.dialog.picker` -,
// a file's preview 760 - `.awr-filedialog__panel`) and is the whole screen on a phone; nothing
// overflows at 320. WIDE_POPUPS_OUT=<dir> also writes a picture of each case there (not a check).

import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

const widths = [320.0, 390.0, 1280.0, 2000.0];
Size sizeOf(double w) => Size(w, w < 600 ? (w < 360 ? 640 : 844) : (w < 1500 ? 800 : 1100));

final _shot = GlobalKey();

Future<void> pumpAt(WidgetTester tester, double width, Widget child) async {
  final size = sizeOf(width);
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    RepaintBoundary(
      key: _shot,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        home: Scaffold(body: SafeArea(child: child)),
      ),
    ),
  );
  await tester.pump();
}

/// A picture of the screen into WIDE_POPUPS_OUT, when it is set.
Future<void> shoot(WidgetTester tester, String name) async {
  final out = Platform.environment['WIDE_POPUPS_OUT'];
  if (out == null) return;
  Directory(out).createSync(recursive: true);
  final boundary = _shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final bytes = await tester.runAsync(() async {
    final image = await boundary.toImage();
    final png = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    return png!.buffer.asUint8List();
  });
  File('$out/$name.png').writeAsBytesSync(bytes!);
}

// The app's composer menu: the thinking levels, then models in two sections with a note each.
ComposerModelChip modelChip({int count = 6}) => ComposerModelChip(
  label: 'Gemini 3.5 Flash',
  value: 'm0',
  options: [
    for (var i = 0; i < count; i++)
      ComposerModelOption(
        id: 'm$i',
        label: i.isEven ? 'Gemini 3.5 Flash' : 'Claude Sonnet 5',
        group: i.isEven ? 'fast' : 'strong',
        section: i < count / 2 ? 'Google' : 'Anthropic',
        provider: i < count / 2 ? 'google' : 'anthropic',
      ),
  ],
  onSelect: (_) {},
);

/// For the pictures only: the text in the fonts the web's renders use (Inter, DejaVu Sans Mono).
Future<void> _loadFonts() async {
  Future<void> family(String name, List<String> files) async {
    final loader = FontLoader(name);
    for (final f in files) {
      loader.addFont(Future.value(ByteData.sublistView(File(f).readAsBytesSync())));
    }
    await loader.load();
  }

  const inter = '/usr/share/fonts/opentype/inter';
  const mono = '/usr/share/fonts/truetype/dejavu';
  final t = AgentChatTheme.resolve();
  final sans = [
    for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold']) '$inter/Inter-$w.otf',
  ];
  for (final n in {'Inter', t.font.family ?? 'Inter'}) {
    await family(n, sans);
  }
  await family(t.mono.family ?? 'monospace', ['$mono/DejaVuSansMono.ttf']);
}

void main() {
  if (Platform.environment['WIDE_POPUPS_OUT'] != null) setUpAll(_loadFonts);

  testWidgets('a note too long for its row goes to a line of its own, at the end (flex-wrap)', (
    tester,
  ) async {
    await pumpAt(
      tester,
      320,
      AgentChat(
        controller: FakeController(),
        model: ComposerModelChip(
          label: 'Auto',
          value: 'auto',
          options: const [
            ComposerModelOption(id: 'auto', label: 'Auto', group: 'Gemini 3.5 Pro · Flash · Lite'),
            ComposerModelOption(id: 'one', label: 'A model', group: 'fast'),
          ],
          onSelect: (_) {},
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('model-chip')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    Rect textIn(String id, String text) => tester.getRect(
      find.descendant(of: find.byKey(ValueKey('model-option-$id')), matching: find.text(text)),
    );
    final long = textIn('auto', 'Gemini 3.5 Pro · Flash · Lite');
    final words = textIn('auto', 'Auto');
    expect(long.top, greaterThanOrEqualTo(words.bottom), reason: 'under the words');
    final row = tester.getRect(find.byKey(const ValueKey('model-option-auto')));
    expect(row.right - long.right, lessThan(12), reason: 'at the end');
    // A short note stays beside its words.
    final short = textIn('one', 'fast');
    expect(short.top, lessThan(textIn('one', 'A model').bottom));
  });
  for (final w in widths) {
    final name = w.toInt();

    testWidgets('$name px: the model menu is as wide as its rows, at its chip', (tester) async {
      final c = FakeController(thinking: 'auto');
      await pumpAt(tester, w, AgentChat(controller: c, showThinking: true, model: modelChip()));
      final chip = tester.getRect(find.byKey(const ValueKey('model-chip')));
      await tester.tap(find.byKey(const ValueKey('model-chip')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final menu = tester.getRect(find.byKey(const ValueKey('model-menu')));
      await shoot(tester, 'flutter-model-menu-$name');
      // The rows' own width: the widest row (the longest label and its note) and the padding -
      // the same at every width that has the room, and nowhere near the window's.
      expect(menu.width, greaterThanOrEqualTo(220));
      expect(menu.width, lessThanOrEqualTo(math.min(420, w - 16)));
      expect(menu.left, greaterThanOrEqualTo(8));
      expect(menu.right, lessThanOrEqualTo(w - 8));
      // `useMenuPlacement` 'left': at the chip's left edge while 248 px are left after it.
      expect(menu.left, moreOrLessEquals(math.max(8, math.min(chip.left, w - 248)), epsilon: 1));
      // Every row as wide as the menu: a note sits at its end, as on the web.
      final row = tester.getRect(find.byKey(const ValueKey('model-option-m1')));
      expect(row.width, moreOrLessEquals(menu.width - 10, epsilon: 1));
    });

    testWidgets('$name px: the consent mode menu is as wide as its rows, at its chip', (
      tester,
    ) async {
      await pumpAt(tester, w, AgentChat(controller: FakeController()));
      final chip = tester.getRect(find.byKey(const ValueKey('mode-chip')));
      await tester.tap(find.byKey(const ValueKey('mode-chip')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final menu = tester.getRect(find.byKey(const ValueKey('mode-menu')));
      await shoot(tester, 'flutter-mode-menu-$name');
      expect(menu.left, greaterThanOrEqualTo(8));
      expect(menu.right, lessThanOrEqualTo(w - 8));
      // 'right': its right edge at the chip's.
      expect(menu.right, moreOrLessEquals(math.min(w - 8, chip.right), epsilon: 1));
      if (w == 2000) {
        // Each mode and its sentence on one line (the web: 574 px in Inter; the test's font is
        // wider), and not a pixel more: the menu does not reach the window's left edge.
        expect(menu.left, greaterThan(100));
        for (final m in ApprovalModeSwitch.modes) {
          final texts = find.descendant(
            of: find.byKey(ValueKey('mode-$m')),
            matching: find.byType(Text),
          );
          final words = tester.getRect(texts.at(0));
          final sentence = tester.getRect(texts.at(1));
          expect(sentence.left, greaterThan(words.right), reason: '$m: beside the name');
          expect(sentence.height, lessThan(2 * words.height), reason: '$m: on one line');
        }
      }
    });

    testWidgets('$name px: the model picker stops at 720 x 760, the whole screen on a phone', (
      tester,
    ) async {
      final chip = modelChip(count: 30);
      await pumpAt(
        tester,
        w,
        Builder(
          builder: (context) =>
              ChatButton(label: 'open', onPressed: () => showModelPicker(context, chip)),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final panel = tester.getRect(find.byKey(const ValueKey('model-picker-panel')));
      await shoot(tester, 'flutter-model-picker-$name');
      final size = sizeOf(w);
      if (w <= 600) {
        expect(panel.width, size.width);
        expect(panel.height, size.height);
      } else {
        // `.dialog.picker`: min(720px, 100vw - 24px) x min(760px, 100dvh - 24px).
        expect(panel.width, moreOrLessEquals(math.min(720, size.width - 24), epsilon: 1));
        expect(panel.height, moreOrLessEquals(math.min(760, size.height - 24), epsilon: 1));
      }
    });

    testWidgets('$name px: the files dialog stops at 760, the whole screen on a phone', (
      tester,
    ) async {
      final vfs = VirtualFileSystem();
      await tester.runAsync(() => vfs.write('/notes/a.md', '# Notes\n\nA line.'));
      final files = WorkspaceFiles(vfs);
      addTearDown(files.dispose);
      await tester.runAsync(files.refresh);
      await pumpAt(
        tester,
        w,
        Builder(
          builder: (context) => ChatButton(
            label: 'open',
            onPressed: () => showFilesPanel(context, files, path: '/notes/a.md'),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final panel = tester.getRect(find.byKey(const ValueKey('files-dialog-panel')));
      await shoot(tester, 'flutter-files-dialog-$name');
      final size = sizeOf(w);
      if (w < 600) {
        expect(panel.width, size.width);
      } else {
        // `.awr-filedialog__panel`: min(760px, 100%) inside 12 px of the window.
        expect(panel.width, moreOrLessEquals(math.min(760, size.width - 24), epsilon: 1));
      }
    });
  }
}
