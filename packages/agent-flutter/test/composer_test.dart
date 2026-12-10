// The composer as a person uses it: "/" commands (built-ins, the agent's skills, a host's command
// that needs its text, with a hint and examples), the model menu (sections) and the model picker
// (a search over a long list, pins, recents), the thinking menu, attachments (a picture
// downscaled, text inlined, a refusal said), the long-text rule (a paste over the limit attached
// whole), a send before the agent is ready - at 320 and 390 px with the accessibility guidelines.

import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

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

Finder get input => find.byKey(const ValueKey('composer-input'));

Future<void> type(WidgetTester tester, String text) async {
  await tester.enterText(input, text);
  await tester.pump();
}

Future<void> enter(WidgetTester tester) async {
  await tester.sendKeyEvent(LogicalKeyboardKey.enter);
  await tester.pump();
}

Uint8List png(int w, int h) => img.encodePng(img.Image(width: w, height: h));

Future<void> a11y(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

void main() {
  group('commands', () {
    testWidgets('"/" lists the built-ins; Enter runs the highlighted one', (tester) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, '/comp');
      expect(find.byKey(const ValueKey('command-palette')), findsOneWidget);
      expect(find.text('/compact'), findsOneWidget);
      expect(find.text('/new'), findsNothing);
      await enter(tester);
      expect(c.calls, contains('compact'));
      expect(find.byKey(const ValueKey('command-palette')), findsNothing);
    });

    testWidgets('a consent mode, /new and /stop from the menu; Escape closes it', (tester) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, '/ask-');
      await tester.tap(find.text('/ask-all'));
      await tester.pump();
      expect(c.calls, contains('mode:ask-all'));
      await type(tester, '/new');
      await enter(tester);
      expect(c.calls, contains('reset'));
      await type(tester, '/s');
      expect(find.byKey(const ValueKey('command-palette')), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pump();
      expect(find.byKey(const ValueKey('command-palette')), findsNothing);
    });

    testWidgets('the "/" button opens every command, grouped; arrows move, Tab picks', (
      tester,
    ) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c));
      await tester.tap(find.byTooltip('Commands ( / )'));
      await tester.pump();
      expect(find.text('Permissions'), findsOneWidget);
      expect(find.text('/stop'), findsOneWidget);
      await tester.tap(input);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.pump();
      expect(c.calls, contains('stop'));
    });

    testWidgets('a command that needs its text: the hint, an example, then it runs', (
      tester,
    ) async {
      final c = FakeController();
      final ran = <String>[];
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          commands: [
            SlashCommand(
              name: 'orchestrate',
              description: 'Run one message as a graph of agents',
              args: 'required',
              argsHint: 'Describe the task for the graph of agents.',
              examples: const ['Compare three laptops:\nprice, weight, battery'],
              run: (args) async => ran.add(args),
            ),
          ],
        ),
      );
      await type(tester, '/orch');
      await tester.tap(find.text('/orchestrate'));
      await tester.pump();
      expect(ran, isEmpty);
      expect(
        find.text(
          'Type your text after /orchestrate, then press Enter. Describe the task for the graph of agents.',
        ),
        findsOneWidget,
      );
      expect(find.text('/orchestrate '), findsOneWidget);
      await enter(tester);
      expect(ran, isEmpty);
      await tester.tap(find.text('Try an example: Compare three laptops'));
      await tester.pump();
      expect(
        find.text('/orchestrate Compare three laptops:\nprice, weight, battery'),
        findsOneWidget,
      );
      await enter(tester);
      expect(ran, ['Compare three laptops:\nprice, weight, battery']);
    });

    testWidgets('the agent\'s skills are "/name" commands that build the goal', (tester) async {
      final c = FakeController()
        ..skillList = [
          {'name': 'chess-coach', 'description': 'Coach a game of chess'},
        ];
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, '/chess');
      expect(find.text('Skills'), findsOneWidget);
      await type(tester, '/chess-coach e4 or d4?');
      await enter(tester);
      expect(c.calls, contains('run:Use the "chess-coach" skill. e4 or d4?'));
    });

    testWidgets('builtinCommands / skillCommands off: no "/" button without commands', (
      tester,
    ) async {
      final c = FakeController()
        ..skillList = [
          {'name': 'x', 'description': 'y'},
        ];
      await pumpChat(
        tester,
        AgentChat(controller: c, builtinCommands: false, skillCommands: false),
      );
      expect(find.byTooltip('Commands ( / )'), findsNothing);
      await type(tester, '/compact');
      expect(find.byKey(const ValueKey('command-palette')), findsNothing);
    });
  });

  group('model and thinking', () {
    testWidgets('a short list is a menu with its sections; picking switches', (tester) async {
      final c = FakeController();
      final picked = <String>[];
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          model: ComposerModelChip(
            label: 'Gemini 3 Flash',
            value: 'flash',
            options: const [
              ComposerModelOption(id: 'auto', label: 'Auto'),
              ComposerModelOption(id: 'flash', label: 'Gemini 3 Flash', section: 'Google'),
              ComposerModelOption(id: 'pro', label: 'Gemini 3 Pro', section: 'Google'),
              ComposerModelOption(id: 'gpt', label: 'GPT-5', section: 'OpenAI'),
            ],
            onSelect: picked.add,
          ),
          thinking: ComposerThinkingChip(value: 'off', onChange: picked.add),
        ),
      );
      await tester.tap(find.byKey(const ValueKey('model-chip')));
      await tester.pumpAndSettle();
      expect(find.text('Google'), findsOneWidget);
      expect(find.text('OpenAI'), findsOneWidget);
      await tester.tap(find.text('GPT-5'));
      await tester.pumpAndSettle();
      expect(picked, ['gpt']);
      await tester.ensureVisible(find.byKey(const ValueKey('thinking-chip')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('thinking-chip')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('High'));
      await tester.pumpAndSettle();
      expect(picked, ['gpt', 'high']);
      // /think too.
      await type(tester, '/think low');
      await enter(tester);
      expect(picked, ['gpt', 'high', 'low']);
    });

    testWidgets('a long list opens the picker: search, pins and recents first', (tester) async {
      final c = FakeController();
      final picked = <String>[];
      final pins = <String>[];
      final options = [
        for (var i = 0; i < 40; i++)
          ComposerModelOption(
            id: i.isEven ? 'openai/gpt-$i' : 'anthropic/claude-$i',
            label: i.isEven ? 'GPT $i' : 'Claude $i',
            provider: 'openrouter',
            providerLabel: 'OpenRouter',
          ),
      ];
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          model: ComposerModelChip(
            label: 'GPT 2',
            value: 'openai/gpt-2',
            options: options,
            recent: const ['anthropic/claude-3'],
            onSelect: picked.add,
            onPin: pins.add,
          ),
        ),
      );
      await tester.tap(find.byKey(const ValueKey('model-chip')));
      await tester.pumpAndSettle();
      expect(find.text('Recent'), findsOneWidget);
      expect(find.text('anthropic'), findsOneWidget);
      await tester.enterText(find.byKey(const ValueKey('model-search')), 'claude 13');
      await tester.pumpAndSettle();
      expect(find.text('openai'), findsNothing);
      await tester.tap(find.byTooltip('Pin Claude 13'));
      await tester.pumpAndSettle();
      expect(pins, ['anthropic/claude-13']);
      expect(find.text('Pinned'), findsOneWidget);
      await tester.tap(
        find.byKey(const ValueKey('model-row-pinned:openrouter|anthropic/claude-13')),
      );
      await tester.pumpAndSettle();
      expect(picked, ['anthropic/claude-13']);
      expect(find.byKey(const ValueKey('model-search')), findsNothing);
    });
  });

  group('attachments', () {
    testWidgets('a picture downscaled, a text file inlined, both sent; a PDF refused in words', (
      tester,
    ) async {
      final c = FakeController()..caps = (images: true, pdf: false, files: null);
      final big = png(3000, 2000);
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          attachmentOptions: ComposerAttachmentOptions(
            pick: () async => [
              PickedFile(name: 'shot.png', mediaType: 'image/png', bytes: big),
              PickedFile(
                name: 'notes.md',
                mediaType: 'text/markdown',
                bytes: Uint8List.fromList(utf8.encode('# Notes\nbuy milk')),
              ),
              PickedFile(name: 'r.pdf', mediaType: 'application/pdf', bytes: Uint8List(10)),
            ],
          ),
        ),
      );
      await tester.runAsync(() async {
        await tester.tap(find.byTooltip('Attach files'));
        await Future<void>.delayed(const Duration(milliseconds: 500));
      });
      await tester.pump();
      expect(find.textContaining('shot.png'), findsOneWidget);
      expect(find.textContaining('notes.md'), findsOneWidget);
      expect(find.textContaining("can't read PDF files"), findsOneWidget);
      await type(tester, 'What is this?');
      await enter(tester);
      final run = c.calls.firstWhere((x) => x.startsWith('run:'));
      expect(run, contains('What is this?\n\nAttached file(s):\n### notes.md\n```\n# Notes'));
      expect(c.lastFiles!.single.name, 'shot.png');
      final sent = c.lastFiles!.single.data as Uint8List;
      expect(sent.length, lessThan(big.length));
      expect(find.textContaining('shot.png'), findsNothing);
    });

    testWidgets('a binary file named as text, too many pictures, too large: each said', (
      tester,
    ) async {
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          attachmentOptions: ComposerAttachmentOptions(
            bounds: const AttachmentBounds(maxImages: 1, maxBytes: 1000),
            imageMaxDimension: null,
            pick: () async => [
              PickedFile(
                name: 'x.txt',
                mediaType: 'text/plain',
                bytes: Uint8List.fromList([0xff, 0xfe, 0]),
              ),
              PickedFile(name: 'a.png', mediaType: 'image/png', bytes: png(4, 4)),
              PickedFile(name: 'b.png', mediaType: 'image/png', bytes: png(4, 4)),
              PickedFile(name: 'c.zip', mediaType: 'application/zip', bytes: Uint8List(5000)),
            ],
          ),
        ),
      );
      await tester.runAsync(() async {
        await tester.tap(find.byTooltip('Attach files'));
        await Future<void>.delayed(const Duration(milliseconds: 300));
      });
      await tester.pump();
      expect(find.textContaining('is not a text file'), findsOneWidget);
      expect(find.textContaining('b.png: not added - at most 1 pictures'), findsOneWidget);
      expect(find.textContaining('c.zip is larger than'), findsOneWidget);
      expect(find.textContaining('a.png'), findsOneWidget);
    });

    testWidgets('a text-only composer has no "+" whatever its attachments say', (tester) async {
      await pumpChat(
        tester,
        AgentComposer(
          running: false,
          onSend: (_, _) => null,
          textOnly: true,
          attachmentOptions: const ComposerAttachmentOptions(),
        ),
      );
      expect(find.byTooltip('Attach files'), findsNothing);
    });

    testWidgets('an agent on a server takes text only: no "+"', (tester) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c, textOnly: true));
      expect(find.byTooltip('Attach files'), findsNothing);
    });
  });

  group('the long-text rule', () {
    testWidgets('a paste over the limit is attached whole; the counter shows near it', (
      tester,
    ) async {
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(controller: c, longText: const ComposerLongText(maxInputChars: 20)),
      );
      await type(tester, 'short text here 18');
      expect(find.byKey(const ValueKey('input-counter')), findsOneWidget);
      expect(find.text('18 / 20'), findsOneWidget);
      final long = 'line\n' * 30;
      await tester.enterText(input, 'short text here 18$long');
      await tester.pump();
      await tester.pump();
      expect(find.text('short text here 18'), findsOneWidget);
      expect(find.textContaining('pasted-'), findsOneWidget);
      expect(find.text('Pasted text attached as a file: 150 characters'), findsOneWidget);
      await enter(tester);
      final run = c.calls.firstWhere((x) => x.startsWith('run:'));
      expect(run, contains('Attached file(s):\n### pasted-'));
      expect(run, contains(long));
    });

    testWidgets('without attachments a long paste is refused in words, never cut', (tester) async {
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          attachmentOptions: null,
          longText: const ComposerLongText(maxInputChars: 10),
        ),
      );
      await tester.enterText(input, 'x' * 30);
      await tester.pump();
      await tester.pump();
      expect(find.text('x' * 30), findsNothing);
      expect(find.textContaining('it was not inserted'), findsOneWidget);
    });
  });

  group('a send before the agent is ready', () {
    testWidgets('while it starts the message waits, then goes; "Do not send" cancels', (
      tester,
    ) async {
      final c = FakeController(status: 'initializing');
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, 'Hello');
      await enter(tester);
      expect(find.text('Sends when the assistant is ready'), findsOneWidget);
      expect(c.calls.where((x) => x.startsWith('run:')), isEmpty);
      c.status('ready');
      await tester.pump();
      await tester.pump();
      expect(c.calls, contains('run:Hello'));
      expect(find.text('Sends when the assistant is ready'), findsNothing);
    });

    testWidgets('an agent that could not start: refused in words, the text kept', (tester) async {
      final c = FakeController(status: 'error');
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, 'Hello');
      await enter(tester);
      expect(
        find.text('Not sent: the assistant could not start. Your message is still in the box.'),
        findsOneWidget,
      );
      expect(find.text('Hello'), findsOneWidget);
      expect(c.calls.where((x) => x.startsWith('run:')), isEmpty);
    });

    testWidgets('a wait that ends in a failure says so', (tester) async {
      final c = FakeController(status: 'initializing');
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, 'Hello');
      await enter(tester);
      c.status('error');
      await tester.pump();
      expect(find.textContaining('could not start'), findsOneWidget);
    });
  });

  for (final width in [320.0, 390.0]) {
    for (final brightness in Brightness.values) {
      testWidgets('${width.round()} px, ${brightness.name}: the palette, notices, chips - a11y', (
        tester,
      ) async {
        final c = FakeController();
        await pumpChat(
          tester,
          AgentChat(
            controller: c,
            model: ComposerModelChip(
              label: 'A model with a long name',
              shortLabel: 'Model',
              options: const [ComposerModelOption(id: 'a', label: 'A')],
              onSelect: (_) {},
            ),
            thinking: ComposerThinkingChip(value: 'medium', onChange: (_) {}),
            longText: const ComposerLongText(maxInputChars: 12),
            commands: [
              SlashCommand(
                name: 'orchestrate',
                description: 'Run as a graph',
                args: 'required',
                examples: const ['An example task'],
                run: (_) async {},
              ),
            ],
          ),
          size: Size(width, 760),
          brightness: brightness,
        );
        await type(tester, '/orchestrate');
        await enter(tester);
        await type(tester, '/');
        expect(tester.takeException(), isNull);
        await a11y(tester);
      });
    }
  }
}
