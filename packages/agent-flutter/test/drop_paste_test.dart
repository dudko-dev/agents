// Files dropped onto the chat and pasted into the composer: the same path as "+" (the same checks,
// the same notices), the drop hint over the drop zone, a paste of text still the box's, the
// clipboard read (files, else a picture only without text), Android's keyboard content, and the
// switch that turns it off. Drops are driven through `desktop_drop`'s own channel, the clipboard
// through `pasteboard`'s and the platform's.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:desktop_drop/desktop_drop.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

const _codec = StandardMethodCodec();

Future<void> pumpChat(WidgetTester tester, Widget chat) async {
  tester.view.physicalSize = const Size(390, 844) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

Finder get input => find.byKey(const ValueKey('composer-input'));
Finder get dropNote => find.text('Drop files here to attach them');

/// One call from the platform's side of `desktop_drop`.
Future<void> dropCall(WidgetTester tester, String method, Object? args) async {
  await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
    'desktop_drop',
    _codec.encodeMethodCall(MethodCall(method, args)),
    (_) {},
  );
  await tester.pump();
}

/// Drag files over [at] (logical pixels; physical on Windows), then drop them there.
Future<void> drop(WidgetTester tester, Offset at, List<String> paths, {double scale = 1}) async {
  await dropCall(tester, 'entered', [at.dx * scale, at.dy * scale]);
  await dropCall(tester, 'updated', [at.dx * scale, at.dy * scale]);
  await tester.runAsync(() async {
    await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
      'desktop_drop',
      _codec.encodeMethodCall(MethodCall('performOperation', paths)),
      (_) {},
    );
    await Future<void>.delayed(const Duration(milliseconds: 400));
  });
  await tester.pump();
}

late Directory tmp;

String file(String name, List<int> bytes) {
  final f = File('${tmp.path}/$name')..writeAsBytesSync(bytes);
  return f.path;
}

Uint8List png(int w, int h) => img.encodePng(img.Image(width: w, height: h));

Future<void> ctrlV(WidgetTester tester, {bool apple = false}) async {
  final mod = apple ? LogicalKeyboardKey.metaLeft : LogicalKeyboardKey.controlLeft;
  await tester.runAsync(() async {
    await tester.sendKeyDownEvent(mod);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyV);
    await tester.sendKeyUpEvent(mod);
    await Future<void>.delayed(const Duration(milliseconds: 300));
  });
  await tester.pump();
  await tester.pump();
}

/// The platform's clipboard holding [text] (null: none).
void clipboardText(WidgetTester tester, String? text) {
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (
    call,
  ) async {
    if (call.method == 'Clipboard.getData') return text == null ? null : {'text': text};
    if (call.method == 'Clipboard.hasStrings') return {'value': text != null && text.isNotEmpty};
    return null;
  });
  addTearDown(
    () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      null,
    ),
  );
}

/// `pasteboard`'s channel: the files copied and the picture it holds.
void pasteboard(WidgetTester tester, {List<String> files = const [], Uint8List? image}) {
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
    const MethodChannel('pasteboard'),
    (call) async => switch (call.method) {
      'files' => files,
      'image' => image,
      _ => null,
    },
  );
  addTearDown(
    () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      const MethodChannel('pasteboard'),
      null,
    ),
  );
}

final _desktop = TargetPlatformVariant.only(TargetPlatform.linux);

void main() {
  setUp(() => tmp = Directory.systemTemp.createTempSync('drop-paste-'));
  tearDown(() => tmp.deleteSync(recursive: true));

  group('drop', () {
    testWidgets('files dropped anywhere on the chat: the hint while dragged, then attached', (
      tester,
    ) async {
      final c = FakeController()..caps = (images: true, pdf: true, files: true);
      await pumpChat(tester, AgentChat(controller: c));
      // Over the transcript, far from the composer: the whole chat is the drop zone.
      await dropCall(tester, 'entered', [195.0, 200.0]);
      expect(dropNote, findsOneWidget);
      await dropCall(tester, 'exited', null);
      expect(dropNote, findsNothing);
      await drop(tester, const Offset(195, 200), [
        file('shot.png', png(8, 8)),
        file('notes.md', utf8.encode('# Notes\nbuy milk')),
      ]);
      expect(dropNote, findsNothing);
      expect(find.textContaining('shot.png'), findsOneWidget);
      expect(find.textContaining('notes.md'), findsOneWidget);
      await tester.enterText(input, 'What is this?');
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      final run = c.calls.firstWhere((x) => x.startsWith('run:'));
      expect(run, contains('### notes.md\n```\n# Notes'));
      expect(c.lastFiles!.single.name, 'shot.png');
    }, variant: _desktop);

    testWidgets('the same checks and notices as "+": refusals said, nothing dropped in silence', (
      tester,
    ) async {
      final c = FakeController()..caps = (images: true, pdf: false, files: null);
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          attachmentOptions: const ComposerAttachmentOptions(
            bounds: AttachmentBounds(maxBytes: 1000, maxSourceBytes: 1000, maxImages: 1),
          ),
        ),
      );
      await drop(tester, const Offset(195, 400), [
        file('r.pdf', Uint8List(10)),
        file('x.txt', [0xff, 0xfe, 0]),
        // Over every bound: never read, refused in words.
        file('big.zip', Uint8List(5000)),
        file('a.png', png(4, 4)),
        file('b.png', png(4, 4)),
      ]);
      expect(find.textContaining("can't read PDF files"), findsOneWidget);
      expect(find.textContaining('is not a text file'), findsOneWidget);
      expect(find.textContaining('big.zip is larger than'), findsOneWidget);
      expect(find.textContaining('b.png: not added - at most 1 pictures'), findsOneWidget);
      expect(find.textContaining('a.png'), findsOneWidget);
    }, variant: _desktop);

    testWidgets('while the agent works a drop is refused in words', (tester) async {
      final c = FakeController(status: 'running');
      await pumpChat(tester, AgentChat(controller: c));
      await drop(tester, const Offset(195, 400), [file('a.png', png(4, 4))]);
      expect(find.textContaining('a.png'), findsNothing);
      expect(find.textContaining('while the assistant'), findsOneWidget);
    }, variant: _desktop);

    testWidgets('a composer on its own takes drops onto itself only', (tester) async {
      final sent = <List<ComposerAttachment>>[];
      await pumpChat(
        tester,
        Column(
          children: [
            const Expanded(child: SizedBox.expand()),
            AgentComposer(
              running: false,
              onSend: (_, a) {
                sent.add(a);
                return null;
              },
              attachmentOptions: const ComposerAttachmentOptions(),
            ),
          ],
        ),
      );
      await dropCall(tester, 'entered', [195.0, 100.0]);
      expect(dropNote, findsNothing);
      await drop(tester, const Offset(195, 100), [file('away.png', png(4, 4))]);
      expect(find.textContaining('away.png'), findsNothing);
      final box = tester.getRect(find.byKey(const ValueKey('composer-box')));
      await dropCall(tester, 'entered', [box.center.dx, box.center.dy]);
      expect(dropNote, findsOneWidget);
      // The hint covers the composer.
      expect(tester.getRect(find.byKey(const ValueKey('composer-drop-note'))), box);
      await drop(tester, box.center, [file('here.png', png(4, 4))]);
      expect(find.textContaining('here.png'), findsOneWidget);
    }, variant: _desktop);

    testWidgets('Windows reports physical pixels', (tester) async {
      await pumpChat(tester, AgentChat(controller: FakeController()));
      // 300 logical px down is 600 physical: inside; read as logical it would be off the screen.
      await drop(tester, const Offset(195, 300), [file('w.png', png(4, 4))], scale: 2);
      expect(find.textContaining('w.png'), findsOneWidget);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    testWidgets('a page pushed over the chat takes no drops meant for it', (tester) async {
      await pumpChat(tester, AgentChat(controller: FakeController()));
      final nav = tester.state<NavigatorState>(find.byType(Navigator));
      unawaited(nav.push(MaterialPageRoute<void>(builder: (_) => const Scaffold())));
      await tester.pumpAndSettle();
      await dropCall(tester, 'entered', [195.0, 300.0]);
      expect(find.text('Drop files here to attach them', skipOffstage: false), findsNothing);
      nav.pop();
      await tester.pumpAndSettle();
      await drop(tester, const Offset(195, 300), [file('after.png', png(4, 4))]);
      expect(find.textContaining('after.png'), findsOneWidget);
    }, variant: _desktop);
  });

  group('paste', () {
    testWidgets('Ctrl+V of a picture attaches it, through the same checks', (tester) async {
      var asked = 0;
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          attachmentOptions: ComposerAttachmentOptions(
            paste: () async {
              asked += 1;
              return [PickedFile(name: 'clip.png', mediaType: 'image/png', bytes: png(4, 4))];
            },
          ),
        ),
      );
      await tester.tap(input);
      await tester.pump();
      await ctrlV(tester);
      expect(asked, 1);
      expect(find.textContaining('clip.png'), findsOneWidget);
    }, variant: _desktop);

    testWidgets('Cmd+V on a Mac', (tester) async {
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          attachmentOptions: ComposerAttachmentOptions(
            paste: () async => [
              PickedFile(name: 'mac.png', mediaType: 'image/png', bytes: png(4, 4)),
            ],
          ),
        ),
      );
      await tester.tap(input);
      await tester.pump();
      await ctrlV(tester, apple: true);
      expect(find.textContaining('mac.png'), findsOneWidget);
    }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

    testWidgets('a paste of text is the box\'s, as text', (tester) async {
      clipboardText(tester, 'hello there');
      pasteboard(tester, image: png(4, 4));
      await pumpChat(tester, AgentChat(controller: FakeController()));
      await tester.tap(input);
      await tester.pump();
      await ctrlV(tester);
      expect(tester.widget<TextField>(input).controller!.text, 'hello there');
      expect(find.textContaining('pasted-'), findsNothing);
    }, variant: _desktop);

    testWidgets('a long paste over the limit is still attached whole as text', (tester) async {
      final long = 'line\n' * 30;
      clipboardText(tester, long);
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          longText: const ComposerLongText(maxInputChars: 20),
        ),
      );
      await tester.tap(input);
      await tester.pump();
      await ctrlV(tester);
      expect(find.text('Pasted text attached as a file: 150 characters'), findsOneWidget);
    }, variant: _desktop);

    testWidgets('the clipboard: files copied first, a picture only without text', (tester) async {
      final a = file('copied.md', utf8.encode('# hi'));
      pasteboard(tester, files: [a], image: png(4, 4));
      clipboardText(tester, 'copied.md');
      var got = <PickedFile>[];
      await tester.runAsync(() async => got = await clipboardComposerFiles(readCap: 1 << 20));
      expect(
        [for (final f in got) '${f.name}|${f.mediaType}|${f.length}'],
        ['copied.md|text/markdown|4'],
      );

      // Text and a picture of it (a word processor): the text wins - nothing to attach.
      pasteboard(tester, image: png(4, 4));
      await tester.runAsync(() async => got = await clipboardComposerFiles(readCap: 1 << 20));
      expect(got, isEmpty);

      // A picture alone (a screenshot): attached, named by its kind.
      clipboardText(tester, null);
      await tester.runAsync(() async => got = await clipboardComposerFiles(readCap: 1 << 20));
      expect(got.single.mediaType, 'image/png');
      expect(got.single.name, matches(RegExp(r'^pasted-\d{4}-\d\d-\d\d-\d{6}\.png$')));

      // A copied file over every bound is not read.
      pasteboard(tester, files: [file('huge.bin', Uint8List(4096))]);
      await tester.runAsync(() async => got = await clipboardComposerFiles(readCap: 1000));
      expect(got.single.size, 4096);
      expect(got.single.bytes, isEmpty);
    });

    testWidgets("Android's keyboard inserts a picture: attached", (tester) async {
      await pumpChat(tester, AgentChat(controller: FakeController()));
      await tester.tap(input);
      await tester.pump();
      final client = tester.testTextInput.log.lastWhere((c) => c.method == 'TextInput.setClient');
      final id = (client.arguments as List).first as int;
      await tester.runAsync(() async {
        await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
          SystemChannels.textInput.name,
          SystemChannels.textInput.codec.encodeMethodCall(
            MethodCall('TextInputClient.performAction', [
              id,
              'TextInputAction.commitContent',
              {
                'mimeType': 'image/png',
                'data': png(4, 4).toList(),
                'uri': 'content://keyboard/sticker.png',
              },
            ]),
          ),
          (_) {},
        );
        await Future<void>.delayed(const Duration(milliseconds: 300));
      });
      await tester.pump();
      expect(find.textContaining('sticker.png'), findsOneWidget);
    });
  });

  group('turned off', () {
    testWidgets('dropAndPaste false: no hint, no drop, Ctrl+V pastes text only', (tester) async {
      var asked = 0;
      clipboardText(tester, 'just text');
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          dropAndPaste: false,
          attachmentOptions: ComposerAttachmentOptions(
            paste: () async {
              asked += 1;
              return [PickedFile(name: 'clip.png', mediaType: 'image/png', bytes: png(4, 4))];
            },
          ),
        ),
      );
      await dropCall(tester, 'entered', [195.0, 300.0]);
      expect(dropNote, findsNothing);
      await drop(tester, const Offset(195, 300), [file('a.png', png(4, 4))]);
      expect(find.textContaining('a.png'), findsNothing);
      await tester.tap(input);
      await tester.pump();
      await ctrlV(tester);
      expect(asked, 0);
      expect(find.textContaining('clip.png'), findsNothing);
      expect(tester.widget<TextField>(input).controller!.text, 'just text');
      // "+" is still there.
      expect(find.byTooltip('Attach files'), findsOneWidget);
    }, variant: _desktop);

    testWidgets('a text-only chat takes no drops', (tester) async {
      await pumpChat(tester, AgentChat(controller: FakeController(), textOnly: true));
      await dropCall(tester, 'entered', [195.0, 300.0]);
      expect(dropNote, findsNothing);
      await drop(tester, const Offset(195, 300), [file('a.png', png(4, 4))]);
      expect(find.textContaining('a.png'), findsNothing);
    }, variant: _desktop);

    testWidgets('a text-only composer takes no drops or pasted files, whatever its options', (
      tester,
    ) async {
      var asked = 0;
      clipboardText(tester, 'words');
      await pumpChat(
        tester,
        AgentComposer(
          running: false,
          onSend: (_, _) => null,
          textOnly: true,
          attachmentOptions: ComposerAttachmentOptions(
            paste: () async {
              asked += 1;
              return [PickedFile(name: 'clip.png', mediaType: 'image/png', bytes: png(4, 4))];
            },
          ),
        ),
      );
      final box = tester.getRect(find.byKey(const ValueKey('composer-box')));
      await dropCall(tester, 'entered', [box.center.dx, box.center.dy]);
      expect(dropNote, findsNothing);
      await drop(tester, box.center, [file('a.png', png(4, 4))]);
      expect(find.textContaining('a.png'), findsNothing);
      await tester.tap(input);
      await tester.pump();
      await ctrlV(tester);
      expect(asked, 0);
      expect(tester.widget<TextField>(input).controller!.text, 'words');
    }, variant: _desktop);

    testWidgets('no attachments of its own (attachmentOptions null): no drops', (tester) async {
      await pumpChat(tester, AgentChat(controller: FakeController(), attachmentOptions: null));
      await drop(tester, const Offset(195, 300), [file('a.png', png(4, 4))]);
      expect(find.textContaining('a.png'), findsNothing);
    }, variant: _desktop);
  });

  group('helpers', () {
    test('a dropped folder is skipped (the web hands one over as an empty item)', () async {
      final got = await droppedComposerFiles([
        DropItemDirectory.fromData(Uint8List(0), const [], name: 'folder', path: 'mem/folder'),
        DropItemFile.fromData(Uint8List.fromList([1, 2]), name: 'a.bin', path: 'mem/a.bin'),
      ], readCap: 100);
      expect([for (final f in got) f.name], ['a.bin']);
    });

    test('a picture\'s type by its first bytes', () {
      expect(imageMediaTypeOf(png(2, 2)), 'image/png');
      expect(imageMediaTypeOf(img.encodeJpg(img.Image(width: 2, height: 2))), 'image/jpeg');
      expect(imageMediaTypeOf(img.encodeGif(img.Image(width: 2, height: 2))), 'image/gif');
      expect(imageMediaTypeOf(img.encodeBmp(img.Image(width: 2, height: 2))), 'image/bmp');
      expect(imageMediaTypeOf(img.encodeTiff(img.Image(width: 2, height: 2))), 'image/tiff');
      expect(
        imageMediaTypeOf(Uint8List.fromList(utf8.encode('RIFF\x00\x00\x00\x00WEBPVP8 '))),
        'image/webp',
      );
      expect(imageMediaTypeOf(Uint8List.fromList(utf8.encode('RIFF\x00\x00\x00\x00WAVE'))), null);
      expect(imageMediaTypeOf(Uint8List.fromList(utf8.encode('hello'))), null);
      expect(imageMediaTypeOf(Uint8List(0)), null);
    });

    test('a pasted file\'s name: its time and kind, a number when taken', () {
      final at = DateTime(2026, 11, 29, 10, 52, 7);
      expect(pastedFileName(at, 'image/png'), 'pasted-2026-11-29-105207.png');
      expect(pastedFileName(at, 'image/jpeg'), 'pasted-2026-11-29-105207.jpg');
      expect(pastedFileName(at, 'image/svg+xml'), 'pasted-2026-11-29-105207.svg');
      expect(pastedFileName(at, ''), 'pasted-2026-11-29-105207.bin');
      expect(
        pastedFileName(at, 'image/png', ['pasted-2026-11-29-105207.png']),
        'pasted-2026-11-29-105207-2.png',
      );
    });
  });
}
