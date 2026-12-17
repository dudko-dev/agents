// What a run generated, in its answer (the React package's `GeneratedMedia` / `TranscriptBlock`):
// a picture read from the workspace and drawn inline, opened in the viewer, with the line naming
// its reference pictures; audio through the host's player, else a chip; a file that is gone, a
// type the core does not generate, no workspace - a chip; the host's `mediaBuilder` and
// `showMedia: false`; the transcript folded - at 320 px with the guidelines.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/web_targets.dart';

/// A 1 x 1 PNG.
final png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
);

Future<void> guidelines(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

Future<void> pumpChat(WidgetTester tester, Widget chat) async {
  tester.view.physicalSize = const Size(320, 800) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump();
  }
}

List<Map<String, Object?>> run({
  String path = '/media/cat.png',
  String mediaType = 'image/png',
  String kind = 'image',
  Map<String, Object?>? references,
}) => [
  {'type': 'run.start', 'goal': 'Draw a cat'},
  {
    'type': 'media.generated',
    'kind': kind,
    'path': path,
    'mediaType': mediaType,
    'bytes': 67,
    'model': 'imagen',
    'references': ?references,
  },
  {'type': 'final', 'text': 'Here is the cat.'},
  {'type': 'done'},
];

void main() {
  testWidgets('a generated picture: inline, read from the workspace, opened in the viewer', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    final vfs = VirtualFileSystem();
    await tester.runAsync(() => vfs.write('/media/cat.png', png, mimeType: 'image/png'));
    final c = FakeController()..events(run());
    await pumpChat(tester, AgentChat(controller: c, files: vfs));
    await settle(tester);
    final picture = find.byKey(const ValueKey('generated-media-/media/cat.png'));
    expect(picture, findsOneWidget);
    expect(
      find.bySemanticsLabel(RegExp('Picture made by the assistant: /media/cat.png')),
      findsOneWidget,
    );
    // Not named again as a file chip under the answer.
    expect(find.text('Files in this answer: 1'), findsNothing);
    expect(tester.takeException(), isNull, reason: 'no overflow at 320 px');
    await guidelines(tester);
    await tester.tap(picture);
    await tester.pumpAndSettle();
    expect(find.byType(ImageViewer), findsOneWidget);
    handle.dispose();
  });

  testWidgets('its reference pictures named under it, or that the model took none', (tester) async {
    final vfs = VirtualFileSystem();
    await tester.runAsync(() => vfs.write('/media/cat.png', png, mimeType: 'image/png'));
    final c = FakeController()
      ..events(
        run(
          references: {
            'used': true,
            'count': 1,
            'paths': ['/attachments/me.jpg'],
          },
        ),
      );
    await pumpChat(tester, AgentChat(controller: c, files: vfs));
    await settle(tester);
    expect(find.text('Reference: me.jpg'), findsOneWidget);

    final unused = FakeController()
      ..events(
        run(
          references: {
            'used': false,
            'count': 1,
            'paths': ['/attachments/me.jpg'],
          },
        ),
      );
    await pumpChat(tester, AgentChat(key: const ValueKey('b'), controller: unused, files: vfs));
    await settle(tester);
    expect(find.textContaining('takes no reference pictures: me.jpg'), findsOneWidget);
  });

  testWidgets('no workspace, a file that is gone, a type the core does not make: a chip', (
    tester,
  ) async {
    final c = FakeController()..events(run());
    await pumpChat(tester, AgentChat(controller: c));
    await settle(tester);
    expect(find.byKey(const ValueKey('generated-media-/media/cat.png')), findsNothing);
    expect(find.byKey(const ValueKey('file-chip-/media/cat.png')), findsOneWidget);

    final vfs = VirtualFileSystem();
    final gone = FakeController()..events(run());
    await pumpChat(tester, AgentChat(key: const ValueKey('g'), controller: gone, files: vfs));
    await settle(tester);
    expect(find.byKey(const ValueKey('generated-media-/media/cat.png')), findsNothing);
    expect(find.textContaining('cat.png'), findsWidgets);

    // An SVG is never drawn as a picture: its chip.
    await tester.runAsync(
      () => vfs.write('/media/x.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'),
    );
    final svg = FakeController()..events(run(path: '/media/x.svg', mediaType: 'image/svg+xml'));
    await pumpChat(tester, AgentChat(key: const ValueKey('s'), controller: svg, files: vfs));
    await settle(tester);
    expect(find.byKey(const ValueKey('generated-media-/media/x.svg')), findsNothing);
    expect(find.byKey(const ValueKey('file-chip-/media/x.svg')), findsOneWidget);
  });

  testWidgets('audio: the host\'s player with the file\'s bytes, typed as generated; else a chip', (
    tester,
  ) async {
    final vfs = VirtualFileSystem();
    final wav = Uint8List.fromList(List.filled(44, 1));
    await tester.runAsync(() => vfs.write('/media/hi.wav', wav, mimeType: 'text/html'));
    final events = run(path: '/media/hi.wav', mediaType: 'audio/wav; codecs=1', kind: 'speech');
    final played = <String>[];
    await pumpChat(
      tester,
      AgentChat(
        controller: FakeController()..events(events),
        files: vfs,
        audioBuilder: (context, media, bytes, type) {
          played.add('${media.path}|$type|${bytes.length}');
          return const SizedBox(key: ValueKey('player'), height: 36);
        },
      ),
    );
    await settle(tester);
    expect(find.byKey(const ValueKey('player')), findsOneWidget);
    expect(played.last, '/media/hi.wav|audio/wav|44', reason: 'never the type the file says');

    await pumpChat(
      tester,
      AgentChat(key: const ValueKey('n'), controller: FakeController()..events(events), files: vfs),
    );
    await settle(tester);
    expect(find.byKey(const ValueKey('player')), findsNothing);
    expect(find.byKey(const ValueKey('file-chip-/media/hi.wav')), findsOneWidget);
  });

  testWidgets('the host\'s mediaBuilder wraps or replaces it; showMedia: false hides it', (
    tester,
  ) async {
    final vfs = VirtualFileSystem();
    await tester.runAsync(() => vfs.write('/media/cat.png', png, mimeType: 'image/png'));
    await pumpChat(
      tester,
      AgentChat(
        controller: FakeController()..events(run()),
        files: vfs,
        mediaBuilder: (context, media, message, fallback) =>
            Column(mainAxisSize: MainAxisSize.min, children: [fallback, Text('by ${media.model}')]),
      ),
    );
    await settle(tester);
    expect(find.byKey(const ValueKey('generated-media-/media/cat.png')), findsOneWidget);
    expect(find.text('by imagen'), findsOneWidget);

    await pumpChat(
      tester,
      AgentChat(
        key: const ValueKey('h'),
        controller: FakeController()..events(run()),
        files: vfs,
        transcript: const TranscriptOptions(showMedia: false),
      ),
    );
    await settle(tester);
    expect(find.byKey(const ValueKey('generated-media-/media/cat.png')), findsNothing);
  });

  testWidgets('what an audio file said: folded, marked as the file\'s, its text as text', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    final c = FakeController()
      ..events([
        {'type': 'run.start', 'goal': 'What does it say?'},
        {
          'type': 'media.transcribed',
          'source': 'attachment',
          'name': 'memo.mp3',
          'text': 'Buy milk **now**',
          'model': 'whisper',
        },
        {'type': 'final', 'text': 'It says to buy milk.'},
        {'type': 'done'},
      ]);
    await pumpChat(tester, AgentChat(controller: c));
    await settle(tester);
    expect(find.text('Transcript of memo.mp3'), findsOneWidget);
    expect(find.text('Buy milk **now**'), findsNothing, reason: 'folded');
    await tester.tap(find.text('Transcript of memo.mp3'));
    await tester.pump();
    expect(find.text('Buy milk **now**'), findsOneWidget, reason: 'as text, never Markdown');
    expect(tester.takeException(), isNull);
    await guidelines(tester);
    handle.dispose();
  });
}
