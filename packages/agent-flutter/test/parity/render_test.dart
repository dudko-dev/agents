// The Flutter side of the look comparison with the web chat: every state of
// tool/parity/states.json drawn by AgentChat at 1280, 390 and 320 px, light and dark, into
// CHAT_PARITY_OUT as flutter-<state>-<width>-<theme>[-<preset>].png - the files
// tool/parity/web/shots.mjs writes for the web, so tool/parity/pairs.sh can put them side by side.
// The text is set in the fonts the browser on this machine uses (Inter, DejaVu Sans Mono).
// Without CHAT_PARITY_OUT nothing runs: this is a tool, not a check.

@TestOn('linux')
library;

import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart';

import '../helpers/fake_controller.dart';

const _inter = '/usr/share/fonts/opentype/inter';
const _mono = '/usr/share/fonts/truetype/dejavu';

Future<void> _loadFonts() async {
  Future<void> family(String name, List<String> files) async {
    final loader = FontLoader(name);
    for (final f in files) {
      loader.addFont(Future.value(ByteData.sublistView(File(f).readAsBytesSync())));
    }
    await loader.load();
  }

  final sans = [
    for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold', 'Italic']) '$_inter/Inter-$w.otf',
  ];
  final mono = ['$_mono/DejaVuSansMono.ttf', '$_mono/DejaVuSansMono-Bold.ttf'];
  final names = <String>{'Inter'};
  final monoNames = <String>{'monospace'};
  for (final preset in [null, ...chatPresetIds]) {
    final t = AgentChatTheme.resolve(preset: preset);
    names.add(t.font.family ?? 'Inter');
    monoNames.add(t.mono.family ?? 'monospace');
  }
  for (final n in names) {
    await family(n, sans);
  }
  for (final n in monoNames) {
    await family(n, mono);
  }
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  await family('MaterialIcons', [
    '$root/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
  ]);
}

Json _json(Object? v) => (v! as Map).cast<String, Object?>();

void main() {
  final out = Platform.environment['CHAT_PARITY_OUT'];
  if (out == null) {
    test('the look comparison is a tool (set CHAT_PARITY_OUT to draw)', () {});
    return;
  }
  final data = _json(jsonDecode(File('tool/parity/states.json').readAsStringSync()));
  final states = _json(data['states']);
  final only = Platform.environment['CHAT_PARITY_ONLY']?.split(',');
  Directory(out).createSync(recursive: true);
  setUpAll(_loadFonts);

  for (final (width, height, phone) in [
    (1280.0, 800.0, false),
    (390.0, 844.0, true),
    (320.0, 640.0, true),
  ]) {
    for (final scheme in ['light', 'dark']) {
      for (final name in states.keys) {
        if (only != null && !only.contains(name)) continue;
        final spec = _json(states[name]);
        for (final preset in [
          null,
          if (name == 'conversation' && scheme == 'dark')
            Platform.environment['CHAT_PARITY_PRESET'] ?? 'graphite',
        ]) {
          final file =
              'flutter-$name-${width.toInt()}-$scheme${preset == null ? '' : '-$preset'}.png';
          testWidgets(file, (tester) async {
            final scale = phone ? 2.0 : 1.0;
            tester.view.physicalSize = Size(width, height) * scale;
            tester.view.devicePixelRatio = scale;
            addTearDown(tester.view.reset);
            debugDefaultTargetPlatformOverride = phone
                ? TargetPlatform.android
                : TargetPlatform.linux;

            final c = _Controller(status: 'ready');
            var at = DateTime.now().millisecondsSinceEpoch - 60000;
            for (final e in spec['events']! as List) {
              c.at(_json(e), at += 1000);
            }
            if (spec['status'] is String) c.status(spec['status']! as String);
            if (spec['question'] != null) {
              c.ask([
                {
                  ..._json(spec['question']),
                  'expiresAt': DateTime.now().millisecondsSinceEpoch + 299000,
                },
              ]);
            }

            final db = await tester.runAsync(
              () => databaseFactoryMemory.openDatabase('parity-$file'),
            );
            final store = ChatStore(db!);
            final vfs = VirtualFileSystem();
            await tester.runAsync(() async {
              for (final chat in (data['chats']! as List).reversed) {
                final m = _json(chat);
                final one = FakeController()
                  ..events([
                    {'type': 'run.start', 'goal': m['title']},
                    {'type': 'final', 'text': 'ok'},
                  ]);
                final two = one.value.messages.map((x) => x.json).toList();
                await store.save(m['id']! as String, [
                  for (var i = 0; i < (m['messageCount']! as int) ~/ 2; i++) ...two,
                ], now: () => m['updatedAt']! as int);
                one.dispose();
              }
              for (final f in data['files']! as List) {
                final m = _json(f);
                await vfs.write(m['path']! as String, m['text']! as String);
              }
            });
            final model = _json(data['model']);
            final chips = spec['chips'] == true;
            final key = GlobalKey();
            await tester.pumpWidget(
              RepaintBoundary(
                key: key,
                child: MaterialApp(
                  debugShowCheckedModeBanner: false,
                  theme: ThemeData(fontFamily: 'Inter'),
                  home: Scaffold(
                    body: AgentChat(
                      controller: c,
                      title: 'Agent',
                      theme: scheme,
                      preset: preset,
                      history: store,
                      files: vfs,
                      defaultHistoryOpen: spec['historyOpen'] == true,
                      defaultFilesOpen: spec['filesOpen'] == true,
                      showContext: spec['context'] as int?,
                      showThinking: chips,
                      transcript: TranscriptOptions(activityOpen: spec['activityOpen'] == true),
                      model: chips
                          ? ComposerModelChip(
                              label: model['label']! as String,
                              value: model['value']! as String,
                              onSelect: (_) {},
                              options: [
                                for (final o in model['options']! as List)
                                  ComposerModelOption(
                                    id: _json(o)['id']! as String,
                                    label: _json(o)['label']! as String,
                                    group: _json(o)['group'] as String?,
                                  ),
                              ],
                            )
                          : null,
                    ),
                  ),
                ),
              ),
            );
            await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
            await tester.pump();
            final attachments = spec['attachments'];
            if (attachments is List) {
              final composer = tester.state<AgentComposerState>(find.byType(AgentComposer));
              await tester.runAsync(
                () => composer.addFiles([
                  for (final a in attachments)
                    PickedFile(
                      name: _json(a)['name']! as String,
                      mediaType: _json(a)['mediaType']! as String,
                      bytes: Uint8List.fromList(utf8.encode(_json(a)['text']! as String)),
                    ),
                ]),
              );
            }
            await tester.pump(const Duration(milliseconds: 400));
            expect(tester.takeException(), isNull, reason: file);

            final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
            final bytes = await tester.runAsync(() async {
              final image = await boundary.toImage(pixelRatio: scale);
              final png = await image.toByteData(format: ui.ImageByteFormat.png);
              image.dispose();
              return png!.buffer.asUint8List();
            });
            File('$out/$file').writeAsBytesSync(bytes!);
            debugDefaultTargetPlatformOverride = null;
            c.dispose();
            await tester.runAsync(db.close);
          });
        }
      }
    }
  }
}

class _Controller extends FakeController {
  _Controller({super.status})
    : super(thinking: 'auto', thinkingLevels: const ['auto', 'off', 'low', 'medium', 'high']);

  void at(Json event, int time) => apply(EventAction(event, at: time));
}
