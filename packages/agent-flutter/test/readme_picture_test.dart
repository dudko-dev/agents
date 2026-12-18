// The README's picture of the chat: AgentChat after a run - a plan of two steps, a tool call that
// reads a file, an answer with a table - on a phone (390 x 844 at 2x), light and dark, in real fonts
// (Inter, DejaVu Sans Mono, the Material icons). The same conversation as the web packages'
// pictures (packages/agent-web-element/e2e/readme-pictures.spec.ts). Without README_PICTURES
// nothing runs: this is a tool, not a check.

@TestOn('linux')
library;

import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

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

  final t = AgentChatTheme.resolve();
  final sans = [
    for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold', 'Italic']) '$_inter/Inter-$w.otf',
  ];
  for (final n in {'Inter', t.font.family ?? 'Inter'}) {
    await family(n, sans);
  }
  for (final n in {'monospace', t.mono.family ?? 'monospace'}) {
    await family(n, ['$_mono/DejaVuSansMono.ttf', '$_mono/DejaVuSansMono-Bold.ttf']);
  }
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  await family('MaterialIcons', [
    '$root/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
  ]);
}

const _read = {'id': 's1', 'description': 'Read the orders in /orders.csv'};
const _total = {'id': 's2', 'description': 'Total the revenue per product'};
const _orders =
    'date,product,qty,price\n2026-11-02,Desk lamp,4,39\n2026-11-05,Notebook,25,6\n'
    '2026-11-09,Desk lamp,3,39\n2026-11-14,Office chair,2,189\n2026-11-21,Notebook,40,6\n'
    '2026-11-28,Office chair,1,189\n';

List<Json> _run() => [
  {
    'type': 'run.start',
    'goal': 'Which product earned the most in November? The orders are in /orders.csv',
  },
  {
    'type': 'plan.created',
    'plan': {
      'thought': 'On it.',
      'steps': [_read, _total],
    },
  },
  {'type': 'step.start', 'step': _read, 'index': 1, 'total': 2},
  {
    'type': 'step.tool-call',
    'step': _read,
    'name': 'fs_read',
    'input': {'path': '/orders.csv'},
  },
  {
    'type': 'step.tool-result',
    'step': _read,
    'name': 'fs_read',
    'ok': true,
    'output': {'path': '/orders.csv', 'content': _orders},
  },
  {
    'type': 'step.complete',
    'step': _read,
    'result': {
      'summary': 'Read 6 orders of 3 products.',
      'blocked': false,
      'toolCalls': [
        {
          'name': 'fs_read',
          'input': {'path': '/orders.csv'},
          'output': {'path': '/orders.csv'},
          'ok': true,
        },
      ],
    },
  },
  {'type': 'step.start', 'step': _total, 'index': 2, 'total': 2},
  {
    'type': 'step.complete',
    'step': _total,
    'result': {
      'summary': 'Office chair \$567, Notebook \$390, Desk lamp \$273.',
      'blocked': false,
      'toolCalls': <Json>[],
    },
  },
  {
    'type': 'final',
    'text':
        '**Office chair** earned the most in November: **\$567** from 3 chairs.\n\n'
        '| Product | Units | Revenue |\n| - | -: | -: |\n| Office chair | 3 | \$567 |\n'
        '| Desk lamp | 7 | \$273 |\n| Notebook | 65 | \$390 |\n\n'
        'Notebooks sold the most units, but at \$6 each they come second in revenue.',
  },
  {
    'type': 'usage',
    'usage': {
      'inputTokens': 6012,
      'outputTokens': 260,
      'totalTokens': 6272,
      'reasoningTokens': 60,
      'cachedInputTokens': 4000,
    },
  },
];

void main() {
  final out = Platform.environment['README_PICTURES'];
  if (out == null) {
    test('the README picture is a tool (set README_PICTURES to draw)', () {});
    return;
  }
  Directory(out).createSync(recursive: true);
  setUpAll(_loadFonts);

  for (final scheme in ['light', 'dark']) {
    testWidgets('flutter-chat-$scheme.png', (tester) async {
      tester.view.physicalSize = const Size(390, 844) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      final c = FakeController()..events(_run());
      final key = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: key,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: ThemeData(fontFamily: 'Inter'),
            home: Scaffold(
              body: SafeArea(
                child: AgentChat(
                  controller: c,
                  title: 'Assistant',
                  theme: scheme,
                  transcript: const TranscriptOptions(activityOpen: true),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
      await tester.pump(const Duration(milliseconds: 400));
      expect(tester.takeException(), isNull);
      final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final bytes = await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: 2);
        final png = await image.toByteData(format: ui.ImageByteFormat.png);
        image.dispose();
        return png!.buffer.asUint8List();
      });
      File('$out/flutter-chat-$scheme.png').writeAsBytesSync(bytes!);
      debugDefaultTargetPlatformOverride = null;
      c.dispose();
    });
  }
}
