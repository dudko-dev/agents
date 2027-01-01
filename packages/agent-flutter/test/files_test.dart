// The workspace in the chat: the files an answer wrote and names as chips, a preview by kind (a
// page only in the sandboxed frame - the shell built by `html_preview.dart` - or as source where
// there is no web engine; Markdown formatted or as source; text as text), the Files panel (add,
// open, delete), attachments saved there before a message goes - at 320 and 390 px with the
// accessibility guidelines.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/web_targets.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

class FakeSurface implements SandboxedFrameSurface {
  static final loads = <({String html, bool scripts})>[];
  static int disposed = 0;
  @override
  Future<void> load(String html, {bool scripts = false}) async =>
      loads.add((html: html, scripts: scripts));
  @override
  Widget build(BuildContext context) => const ColoredBox(
    key: ValueKey('fake-frame'),
    color: Color(0xffeeeeee),
    child: SizedBox.expand(),
  );
  @override
  void dispose() => disposed++;
}

Future<void> pumpChat(
  WidgetTester tester,
  Widget chat, {
  Size size = const Size(390, 844),
  Brightness brightness = Brightness.light,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.platformBrightnessTestValue = brightness;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

/// Let the workspace's async reads land.
Future<void> settle(WidgetTester tester) async {
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
  await tester.pump();
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
  await tester.pump();
}

const page = '<!doctype html><title>Site</title><link href="style.css"><p>Hello</p>';

List<Map<String, Object?>> run(String answer) => [
  {'type': 'run.start', 'goal': 'Make a site'},
  {
    'type': 'file.written',
    'path': '/site/index.html',
    'mediaType': 'text/html',
    'bytes': page.length,
  },
  {'type': 'final', 'text': answer},
  {'type': 'done'},
];

Future<VirtualFileSystem> workspace() async {
  final vfs = VirtualFileSystem();
  await vfs.write('/site/index.html', page, mimeType: 'text/html');
  await vfs.write('/notes/a.md', '# Notes\n\n**bold** point');
  await vfs.write('/r.csv', 'a,b\n1,2\n');
  return vfs;
}

/// Listings answered when the test says, each with what the store held when it was asked.
class _SlowListing extends MemoryVfsStore implements VfsHeaderStore {
  final asked = <Completer<void>>[];

  @override
  Future<List<VirtualFileInfo>> infos(String prefix) async {
    final held = [for (final f in await all(prefix)) f.info];
    final answer = Completer<void>();
    asked.add(answer);
    await answer.future;
    return held;
  }
}

/// A store with no room, that says so when [asked] completes.
class _FullStore extends MemoryVfsStore {
  _FullStore(this.asked);
  final Future<void> asked;

  @override
  Future<void> put(String key, VirtualFile file) async {
    await asked;
    throw StateError('no room');
  }
}

void main() {
  setUp(FakeSurface.loads.clear);

  test(
    'the workspace is listed once at a time, and once more for what changed meanwhile',
    () async {
      final store = _SlowListing();
      final vfs = VirtualFileSystem(store: store);
      final files = WorkspaceFiles(vfs);
      addTearDown(files.dispose);
      Future<void> settled() => Future<void>.delayed(Duration.zero);
      await settled();
      for (var i = 0; i < 5; i++) {
        await vfs.write('/$i.txt', 'x');
      }
      var done = false;
      unawaited(files.refresh().then((_) => done = true));
      await settled();
      expect(store.asked, hasLength(1), reason: 'none beside the one under way');
      store.asked[0].complete();
      await settled();
      expect(store.asked, hasLength(2), reason: 'one more, however many changes there were');
      expect(done, isFalse, reason: 'what was asked for is a listing made after the asking');
      store.asked[1].complete();
      await settled();
      expect(done, isTrue);
      expect(files.files, hasLength(5));
      expect(store.asked, hasLength(2));
      // Idle again: the next change is listed.
      await vfs.delete('/0.txt');
      await settled();
      expect(store.asked, hasLength(3));
      store.asked[2].complete();
      await settled();
      expect(files.files, hasLength(4));
    },
  );

  testWidgets('the chat gone while an attachment is saved: its failure is told to no one', (
    tester,
  ) async {
    final asked = Completer<void>();
    final c = FakeController();
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        files: VirtualFileSystem(store: _FullStore(asked.future)),
        attachmentOptions: ComposerAttachmentOptions(
          pick: () async => [
            PickedFile(name: 'a.txt', mediaType: 'text/plain', bytes: Uint8List.fromList([97])),
          ],
        ),
      ),
    );
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('Attach files'));
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pump();
    await tester.enterText(find.byKey(const ValueKey('composer-input')), 'Read it');
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('Send'));
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(() async {
      asked.complete();
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(c.calls.where((x) => x.startsWith('run:')), isEmpty);
  });

  testWidgets('a written page: a chip, its preview in the sandboxed frame, its source', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done: the site is in `/site/index.html`.'));
    await pumpChat(
      tester,
      AgentChat(controller: c, files: vfs, sandboxedFrameFactory: FakeSurface.new),
    );
    await settle(tester);
    expect(find.text('Files written in this answer: 1'), findsOneWidget);
    // The page it wrote is not named twice (excluded from the named chips).
    expect(find.text('Files in this answer: 1'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('file-chip-/site/index.html')));
    await settle(tester);
    expect(find.byKey(const ValueKey('fake-frame')), findsOneWidget);
    expect(FakeSurface.loads.single.html, page);
    expect(FakeSurface.loads.single.scripts, isFalse);
    expect(find.textContaining('isolated · no network · scripts off'), findsOneWidget);
    expect(find.text('linked files are not loaded: style.css'), findsOneWidget);
    await tester.tap(find.byTooltip('Source'));
    await settle(tester);
    expect(find.byKey(const ValueKey('fake-frame')), findsNothing);
    expect(find.textContaining('<p>Hello</p>', findRichText: true), findsOneWidget);
    expect(find.text('shown as text, nothing runs'), findsOneWidget);
  });

  testWidgets('htmlScripts runs a page\'s own scripts - still in the sandboxed frame', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done.'));
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        files: vfs,
        htmlScripts: true,
        sandboxedFrameFactory: FakeSurface.new,
      ),
    );
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('file-chip-/site/index.html')));
    await settle(tester);
    expect(FakeSurface.loads.single.scripts, isTrue);
  });

  testWidgets('no web engine on the platform: the page is its source, said so', (tester) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done.'));
    await pumpChat(tester, AgentChat(controller: c, files: vfs, sandboxedFrameFactory: () => null));
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('file-chip-/site/index.html')));
    await settle(tester);
    expect(find.textContaining('cannot draw the page in an isolated frame'), findsOneWidget);
    expect(find.textContaining('<p>Hello</p>', findRichText: true), findsOneWidget);
  });

  testWidgets('the files an answer names: only those of the workspace, each once', (tester) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()
      ..events([
        {'type': 'run.start', 'goal': 'Summarise'},
        {
          'type': 'final',
          'text':
              'See `/notes/a.md`, [the table](/r.csv), `/missing.md` and [again](/notes/a.md).\n```\n`/r.csv`\n```',
        },
        {'type': 'done'},
      ]);
    await pumpChat(tester, AgentChat(controller: c, files: vfs));
    await settle(tester);
    expect(find.text('Files in this answer: 2'), findsOneWidget);
    expect(find.byKey(const ValueKey('file-chip-/notes/a.md')), findsOneWidget);
    expect(find.byKey(const ValueKey('file-chip-/r.csv')), findsOneWidget);
    expect(find.byKey(const ValueKey('file-chip-/missing.md')), findsNothing);
    // Markdown: formatted, then its source.
    await tester.tap(find.byKey(const ValueKey('file-chip-/notes/a.md')));
    await settle(tester);
    expect(find.text('Notes'), findsWidgets);
    await tester.tap(find.byTooltip('Source'));
    await settle(tester);
    expect(find.textContaining('**bold** point', findRichText: true), findsOneWidget);
  });

  testWidgets('a file deleted after the answer: its chip says it is gone', (tester) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done.'));
    await pumpChat(tester, AgentChat(controller: c, files: vfs));
    await settle(tester);
    await tester.runAsync(() => vfs.delete('/site/index.html'));
    await settle(tester);
    expect(find.textContaining('no longer in the files'), findsOneWidget);
  });

  testWidgets('Esc closes the Files panel over a narrow chat, opened by its button', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    await pumpChat(
      tester,
      Center(
        child: SizedBox(
          width: 390,
          child: AgentChat(controller: FakeController(), files: vfs, title: 'A'),
        ),
      ),
    );
    await settle(tester);
    // As a keyboard does it: the button has the focus when the panel opens.
    final button = find.byKey(const ValueKey('files-open'));
    Focus.of(
      tester.element(find.descendant(of: button, matching: find.byType(CustomPaint)).last),
    ).requestFocus();
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('panel-scrim')), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.byType(FilesPanel), findsNothing);
  });

  testWidgets('the Files panel: every file, add one, open one, delete one', (tester) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController();
    await pumpChat(tester, AgentChat(controller: c, files: vfs, title: 'A'));
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('files-open')));
    await tester.pumpAndSettle();
    // The panel's head is the word alone, as on the web; the rows are the count.
    expect(
      find.descendant(of: find.byType(FilesPanel), matching: find.text('Files')),
      findsOneWidget,
    );
    expect(find.byWidgetPredicate((w) => '${w.key}'.contains('files-row-')), findsNWidgets(3));
    expect(find.byKey(const ValueKey('files-row-/r.csv')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('files-row-/r.csv')));
    await settle(tester);
    expect(find.byKey(const ValueKey('file-preview-/r.csv')), findsOneWidget);
    await tester.tap(find.byTooltip('Delete r.csv'));
    await settle(tester);
    // The row eases out.
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('files-row-/r.csv')), findsNothing);
    expect(find.byWidgetPredicate((w) => '${w.key}'.contains('files-row-')), findsNWidgets(2));
  });

  testWidgets('FilesPanel: "Add files" writes under /attachments/, never over a file', (
    tester,
  ) async {
    final vfs = VirtualFileSystem();
    late WorkspaceFiles files;
    await tester.runAsync(() async {
      await vfs.write('/attachments/a.txt', 'old');
      files = WorkspaceFiles(vfs);
    });
    addTearDown(files.dispose);
    await pumpChat(
      tester,
      FilesPanel(
        files: files,
        pick: () async => [
          PickedFile(
            name: 'a.txt',
            mediaType: 'text/plain',
            bytes: Uint8List.fromList(utf8.encode('new')),
          ),
        ],
      ),
    );
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('files-add')));
    await settle(tester);
    // The new row eases in.
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('files-row-/attachments/a-2.txt')), findsOneWidget);
    final old = await tester.runAsync(() => vfs.read('/attachments/a.txt'));
    expect(old!.content, 'old');
  });

  testWidgets(
    'attachments are saved in the workspace before the message goes, named to the model',
    (tester) async {
      final vfs = VirtualFileSystem();
      // A file of that name is there already: never written over.
      await tester.runAsync(() => vfs.write('/attachments/notes.md', 'old'));
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          files: vfs,
          attachmentOptions: ComposerAttachmentOptions(
            pick: () async => [
              PickedFile(
                name: 'notes.md',
                mediaType: 'text/markdown',
                bytes: Uint8List.fromList(utf8.encode('# N')),
              ),
            ],
          ),
        ),
      );
      await tester.runAsync(() async {
        await tester.tap(find.byTooltip('Attach files'));
        await Future<void>.delayed(const Duration(milliseconds: 50));
      });
      await tester.pump();
      await tester.enterText(find.byKey(const ValueKey('composer-input')), 'Read it');
      await tester.runAsync(() async {
        await tester.tap(find.byTooltip('Send'));
        await Future<void>.delayed(const Duration(milliseconds: 50));
      });
      await tester.pump();
      final goal = c.calls.firstWhere((x) => x.startsWith('run:'));
      expect(goal, contains('### notes.md (also saved as /attachments/notes-2.md)'));
      final old = await tester.runAsync(() => vfs.read('/attachments/notes.md'));
      expect(old!.content, 'old');
      final saved = await tester.runAsync(() => vfs.read('/attachments/notes-2.md'));
      expect(saved!.content, '# N');
    },
  );

  testWidgets('keepAttachments false: an attachment goes with the message only, nothing kept', (
    tester,
  ) async {
    final vfs = VirtualFileSystem();
    final c = FakeController();
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        files: vfs,
        keepAttachments: false,
        attachmentOptions: ComposerAttachmentOptions(
          pick: () async => [
            PickedFile(
              name: 'notes.md',
              mediaType: 'text/markdown',
              bytes: Uint8List.fromList(utf8.encode('# N')),
            ),
          ],
        ),
      ),
    );
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('Attach files'));
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pump();
    await tester.enterText(find.byKey(const ValueKey('composer-input')), 'Read it');
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('Send'));
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pump();
    final goal = c.calls.firstWhere((x) => x.startsWith('run:'));
    expect(goal, contains('### notes.md'));
    expect(goal, contains('# N'));
    expect(goal, isNot(contains('also saved as')));
    expect(await tester.runAsync(vfs.list), isEmpty);
  });

  for (final earlier in [false, true]) {
    final name = earlier ? 'showFiles (the earlier name)' : 'showFilesPanel';
    testWidgets('$name false: no Files button or panel, the chips stay, a link opens nothing', (
      tester,
    ) async {
      final vfs = (await tester.runAsync(workspace))!;
      final c = FakeController()..events(run('See `/notes/a.md`.'));
      final chat = earlier
          // ignore: deprecated_member_use_from_same_package
          ? AgentChat(controller: c, files: vfs, title: 'A', showFiles: false)
          : AgentChat(controller: c, files: vfs, title: 'A', showFilesPanel: false);
      expect(chat.showFilesPanel, isFalse);
      await pumpChat(tester, chat);
      await settle(tester);
      expect(find.byKey(const ValueKey('files-open')), findsNothing);
      expect(find.byType(FilesPanel), findsNothing);
      expect(find.text('Files written in this answer: 1'), findsOneWidget);
      expect(find.byKey(const ValueKey('file-chip-/notes/a.md')), findsOneWidget);
      for (final m in tester.widgetList<MessageList>(find.byType(MessageList))) {
        expect(m.onOpenFile, isNull);
      }
    });
  }

  testWidgets('the Files panel on: a workspace link of an answer opens the panel at that file', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done.'));
    await pumpChat(tester, AgentChat(controller: c, files: vfs, title: 'A'));
    await settle(tester);
    final list = tester.widget<MessageList>(find.byType(MessageList));
    expect(list.onOpenFile, isNotNull);
    list.onOpenFile!('/r.csv');
    await tester.pumpAndSettle();
    await settle(tester);
    expect(find.byType(FilesPanel), findsOneWidget);
  });

  testWidgets('glass: the Files panel blurs what is behind it, over a narrow chat too', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done.'));
    await pumpChat(tester, AgentChat(controller: c, files: vfs, title: 'A', skin: 'glass'));
    await settle(tester);
    tester.widget<MessageList>(find.byType(MessageList)).onOpenFile!('/r.csv');
    await tester.pumpAndSettle();
    await settle(tester);
    final panel = find.byType(FilesPanel);
    expect(panel, findsOneWidget);
    expect(find.ancestor(of: panel, matching: find.byType(BackdropFilter)), findsOneWidget);
  });

  testWidgets('glass beside a wide chat: the saved chats and the Files panel open together', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final c = FakeController()..events(run('Done.'));
    await pumpChat(
      tester,
      AgentChat(controller: c, files: vfs, history: ChatStore(db!), title: 'A', skin: 'glass'),
      size: const Size(1280, 800),
    );
    await settle(tester);
    tester.widget<MessageList>(find.byType(MessageList)).onOpenFile!('/r.csv');
    await tester.pumpAndSettle();
    await settle(tester);
    // Two glass panes side by side, each blurred, with keys of their own (one key for both was a
    // "Duplicate keys" failure in the chat's row).
    expect(tester.takeException(), isNull);
    expect(find.byType(FilesPanel), findsOneWidget);
    expect(find.byKey(const ValueKey('chat-aside-glass')), findsOneWidget);
    expect(find.byKey(const ValueKey('chat-aside-glass-end')), findsOneWidget);
  });

  testWidgets('the default skin: the Files panel is opaque, nothing blurred', (tester) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('Done.'));
    await pumpChat(tester, AgentChat(controller: c, files: vfs, title: 'A'));
    await settle(tester);
    tester.widget<MessageList>(find.byType(MessageList)).onOpenFile!('/r.csv');
    await tester.pumpAndSettle();
    await settle(tester);
    final panel = find.byType(FilesPanel);
    expect(find.ancestor(of: panel, matching: find.byType(BackdropFilter)), findsNothing);
  });

  testWidgets('showFileChips false: no chips under the answer, the panel still there', (
    tester,
  ) async {
    final vfs = (await tester.runAsync(workspace))!;
    final c = FakeController()..events(run('See `/notes/a.md`.'));
    await pumpChat(tester, AgentChat(controller: c, files: vfs, title: 'A', showFileChips: false));
    await settle(tester);
    expect(find.text('Files written in this answer: 1'), findsNothing);
    expect(find.byKey(const ValueKey('file-chip-/notes/a.md')), findsNothing);
    expect(find.byKey(const ValueKey('files-open')), findsOneWidget);
  });

  testWidgets('a save that fails: the message does not go, said in words, files kept', (
    tester,
  ) async {
    final vfs = VirtualFileSystem(maxFileBytes: 2);
    final c = FakeController();
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        files: vfs,
        attachmentOptions: ComposerAttachmentOptions(
          pick: () async => [
            // The first fits and is written; the second does not: the first is deleted again.
            PickedFile(name: 'a.txt', mediaType: 'text/plain', bytes: Uint8List.fromList([97])),
            PickedFile(
              name: 'big.txt',
              mediaType: 'text/plain',
              bytes: Uint8List.fromList(utf8.encode('too big')),
            ),
          ],
        ),
      ),
    );
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('Attach files'));
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pump();
    await tester.enterText(find.byKey(const ValueKey('composer-input')), 'Read it');
    await tester.runAsync(() async {
      await tester.tap(find.byTooltip('Send'));
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await tester.pump();
    expect(c.calls.where((x) => x.startsWith('run:')), isEmpty);
    expect(find.textContaining('big.txt: could not be saved'), findsOneWidget);
    expect(find.textContaining('big.txt'), findsWidgets);
    expect(await tester.runAsync(vfs.list), isEmpty);
  });

  for (final width in [320.0, 390.0]) {
    for (final brightness in Brightness.values) {
      testWidgets('${width.round()} px, ${brightness.name}: chips and a preview - a11y', (
        tester,
      ) async {
        final vfs = (await tester.runAsync(workspace))!;
        final c = FakeController()..events(run('See `/notes/a.md` and `/r.csv`.'));
        await pumpChat(
          tester,
          AgentChat(controller: c, files: vfs, title: 'A', sandboxedFrameFactory: FakeSurface.new),
          size: Size(width, 900),
          brightness: brightness,
        );
        await settle(tester);
        await tester.tap(find.byKey(const ValueKey('file-chip-/r.csv')));
        await settle(tester);
        expect(tester.takeException(), isNull);
        await expectLater(tester, meetsGuideline(webTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(tester, meetsGuideline(textContrastGuideline));
      });
    }
  }
}
