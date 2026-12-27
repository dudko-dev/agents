// The composer as a person uses it: "/" commands (built-ins, the agent's skills, a host's command
// that needs its text, with a hint and examples), the model menu (sections) and the model picker
// (a search over a long list, pins, recents), the thinking menu, attachments (a picture
// downscaled, text inlined, a refusal said), the long-text rule (a paste over the limit attached
// whole), a send before the agent is ready - at 320 and 390 px with the accessibility guidelines.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';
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
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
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

    testWidgets('/new without saved chats clears the conversation, a run under way or not', (
      tester,
    ) async {
      final c = FakeController(status: 'running');
      await pumpChat(tester, AgentChat(controller: c));
      await type(tester, '/new');
      expect(find.text('Clear this conversation'), findsOneWidget);
      expect(find.text('New chat'), findsNothing);
      await tester.tap(find.byKey(const ValueKey('command-new')));
      await tester.pump();
      expect(c.calls, contains('reset'));
    });

    test('agentCommands: "/new" in a composer of your own', () {
      final l = AgentLabels.forLocale('en');
      final idle = FakeController();
      final busy = FakeController(status: 'running');
      var started = 0;
      SlashCommand? of(FakeController c, {bool chats = true, bool? disabled}) => agentCommands(
        c,
        l,
        onNewChat: chats ? () => started++ : null,
        newChatDisabled: disabled,
      ).where((x) => x.name == 'new').firstOrNull;

      expect(of(idle)!.description, 'New chat');
      unawaited(of(idle)!.run!(''));
      expect(started, 1);
      expect(idle.calls, isEmpty);
      expect(of(busy), isNull);
      expect(of(busy, disabled: false), isNotNull);
      expect(of(idle, disabled: true), isNull);
      // Without saved chats there is nothing to disable.
      expect(of(busy, chats: false, disabled: true)!.description, 'Clear this conversation');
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

    testWidgets('a screen reader meets the command list and presses a command', (tester) async {
      final semantics = tester.ensureSemantics();
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c));
      await tester.tap(find.byTooltip('Commands ( / )'));
      await tester.pumpAndSettle();
      // The finder walks the tree in the order a screen reader does.
      final stop = find.semantics.byPredicate((n) => n.label.startsWith('/stop'));
      expect(stop, findsOne);
      tester.semantics.tap(stop);
      await tester.pump();
      expect(c.calls, contains('stop'));
      semantics.dispose();
    });

    testWidgets('the "/" button opens every command, grouped; arrows move, Tab picks', (
      tester,
    ) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c));
      await tester.tap(find.byTooltip('Commands ( / )'));
      await tester.pump();
      expect(find.text('Permissions'), findsWidgets);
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
      expect(find.text('GOOGLE'), findsOneWidget);
      expect(find.text('OPENAI'), findsOneWidget);
      await tester.ensureVisible(find.text('GPT-5'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('GPT-5'));
      await tester.pumpAndSettle();
      expect(picked, ['gpt']);
      // One chip for both, as on the web: the levels are the menu's first section.
      await tester.tap(find.byKey(const ValueKey('model-chip')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const ValueKey('thinking-high')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('thinking-high')));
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

  group('a file the host converts (convertFile)', () {
    testWidgets('convert "always": every PDF through the host, even for a model that reads PDFs', (
      tester,
    ) async {
      final c = FakeController()..caps = (images: true, pdf: true, files: null);
      final converted = <String>[];
      final files = VirtualFileSystem(store: MemoryVfsStore(), namespace: 't');
      final original = Uint8List.fromList(utf8.encode('%PDF-1.4 the original'));
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          files: files,
          convert: 'always',
          convertFile: (f) async {
            converted.add(f.name);
            return ConvertedFile(
              text: 'the beginning',
              name: 'r.excerpt.md',
              companions: [
                (name: 'r.pdf', content: f.bytes, mediaType: 'application/pdf'),
                (name: 'r.md', content: 'the whole text', mediaType: 'text/markdown'),
              ],
            );
          },
          attachmentOptions: ComposerAttachmentOptions(
            pick: () async => [
              PickedFile(name: 'r.pdf', mediaType: 'application/pdf', bytes: original),
            ],
          ),
        ),
      );
      await tester.runAsync(() async {
        await tester.tap(find.byTooltip('Attach files'));
        await Future<void>.delayed(const Duration(milliseconds: 500));
      });
      await tester.pump();
      expect(converted, ['r.pdf']);
      expect(find.textContaining('r.excerpt.md'), findsOneWidget);
      // Nothing is kept before the message is sent.
      expect(await tester.runAsync(files.list), isEmpty);
      await type(tester, 'Read it');
      await enter(tester);
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
      await tester.pump();
      final kept = await tester.runAsync(files.list);
      expect(kept!.map((f) => f.path).toSet(), {
        '/attachments/r.excerpt.md',
        '/attachments/r.pdf',
        '/attachments/r.md',
      });
      expect(
        (await tester.runAsync(() => files.read('/attachments/r.md')))!.content,
        'the whole text',
      );
      expect(c.calls.firstWhere((x) => x.startsWith('run:')), contains('the beginning'));
    });

    testWidgets('"when-needed" (the default): a model that reads PDFs gets the PDF itself', (
      tester,
    ) async {
      final c = FakeController()..caps = (images: true, pdf: true, files: null);
      var calls = 0;
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          convertFile: (f) async {
            calls++;
            return const ConvertedFile(text: 'x');
          },
          attachmentOptions: ComposerAttachmentOptions(
            pick: () async => [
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
      expect(calls, 0);
      expect(find.textContaining('r.pdf'), findsOneWidget);
    });

    testWidgets('a refusal from the host is said as it is, and nothing is attached', (
      tester,
    ) async {
      final c = FakeController()..caps = (images: true, pdf: false, files: null);
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          convertFile: (f) async => throw const ConvertRefused('This PDF could not be read.'),
          attachmentOptions: ComposerAttachmentOptions(
            pick: () async => [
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
      expect(find.text('This PDF could not be read.'), findsOneWidget);
      expect(find.textContaining('r.pdf'), findsNothing);
    });
  });

  group('columnMaxWidth: a host\'s readable column', () {
    Future<Rect> composerAt(WidgetTester tester, double? column, double width) async {
      await pumpChat(
        tester,
        AgentChat(controller: FakeController(), columnMaxWidth: column, showHistory: false),
        size: Size(width, 900),
      );
      return tester.getRect(find.byType(AgentComposer));
    }

    testWidgets('a wide chat keeps the composer to the column, centred', (tester) async {
      final r = await composerAt(tester, 832, 1280);
      expect(r.width, moreOrLessEquals(832, epsilon: 1));
      expect(r.center.dx, moreOrLessEquals(640, epsilon: 1));
    });

    testWidgets('narrower than the column, or none: the whole width as before', (tester) async {
      final none = await composerAt(tester, null, 1280);
      expect(none.width, greaterThan(1200));
      final narrow = await composerAt(tester, 832, 390);
      final plain = await composerAt(tester, null, 390);
      expect(narrow, plain);
    });
  });

  group('saveAttachments: what a converted attachment keeps with it', () {
    ComposerAttachment item() => ComposerAttachment(
      name: 'r.excerpt.md',
      mediaType: 'text/markdown',
      kind: 'text',
      text: 'The whole text is in the workspace file /attachments/r.md - read it.',
      converted: true,
      companions: [
        (name: 'r.pdf', content: Uint8List.fromList([1, 2, 3]), mediaType: 'application/pdf'),
        (name: 'r.md', content: 'the whole text', mediaType: 'text/markdown'),
      ],
    );

    test('each companion written beside it, the bytes as bytes', () async {
      final vfs = VirtualFileSystem(store: MemoryVfsStore(), namespace: 't');
      final a = item();
      expect((await saveAttachments(vfs, [a])).failed, isEmpty);
      expect(a.path, '/attachments/r.excerpt.md');
      expect((await vfs.read('/attachments/r.md'))!.content, 'the whole text');
      expect((await vfs.read('/attachments/r.pdf'))!.encoding, 'base64');
      expect(a.text, contains('/attachments/r.md '));
    });

    test('guard: a companion\'s path taken - the text names the free path it went to', () async {
      final vfs = VirtualFileSystem(store: MemoryVfsStore(), namespace: 't');
      await vfs.write('/attachments/r.md', 'another message\'s file');
      final a = item();
      expect((await saveAttachments(vfs, [a])).failed, isEmpty);
      expect((await vfs.read('/attachments/r.md'))!.content, "another message's file");
      expect((await vfs.read('/attachments/r-2.md'))!.content, 'the whole text');
      expect(a.text, contains('/attachments/r-2.md '));
      expect(a.text, isNot(contains('/attachments/r.md ')));
      expect((await vfs.read('/attachments/r.excerpt.md'))!.content, a.text);
    });

    test('guard: a write that fails takes the whole message back, its text as it was', () async {
      final store = _FailingStore('r.excerpt.md');
      final vfs = VirtualFileSystem(store: store, namespace: 't');
      await vfs.write('/attachments/r.md', 'taken');
      store.armed = true;
      final a = item();
      final before = a.text;
      expect((await saveAttachments(vfs, [a])).failed, ['r.excerpt.md']);
      expect((await vfs.list()).map((f) => f.path), ['/attachments/r.md']);
      expect(a.path, isNull);
      expect(a.text, before);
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

  group('the thinking chip of the agent itself (showThinking)', () {
    Finder chip() => find.byKey(const ValueKey('thinking-chip'));
    Future<void> open(WidgetTester tester) async {
      await tester.ensureVisible(chip());
      await tester.pumpAndSettle();
      await tester.tap(chip());
      await tester.pumpAndSettle();
    }

    testWidgets('hidden by default: no chip, no /think', (tester) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c));
      expect(chip(), findsNothing);
      await type(tester, '/th');
      expect(find.text('/think'), findsNothing);
      await type(tester, '/think high');
      await enter(tester);
      expect(c.value.thinking, 'auto', reason: 'no command without the chip');
    });

    testWidgets('shown with showThinking: every level the controller offers, by its label; a pick '
        'is setThinking', (tester) async {
      final c = FakeController();
      await pumpChat(tester, AgentChat(controller: c, showThinking: true));
      expect(chip(), findsOneWidget);
      // 'auto' reads as "Default".
      expect(tester.getSemantics(chip()).label, 'Thinking: Default');
      await open(tester);
      for (final id in thinkingChoices) {
        expect(find.byKey(ValueKey('thinking-$id')), findsOneWidget, reason: id);
      }
      String label(String id) => tester
          .widget<Text>(
            find.descendant(of: find.byKey(ValueKey('thinking-$id')), matching: find.byType(Text)),
          )
          .data!;
      expect(
        [for (final id in thinkingChoices) label(id)],
        ['Default', 'No thinking', 'Low', 'Medium', 'High', 'Extra high', 'Max'],
      );
      await tester.ensureVisible(find.byKey(const ValueKey('thinking-max')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('thinking-max')));
      await tester.pumpAndSettle();
      expect(c.value.thinking, 'max');
      expect(tester.getSemantics(chip()).label, 'Thinking: Max');
      await open(tester);
      await tester.ensureVisible(find.byKey(const ValueKey('thinking-xhigh')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('thinking-xhigh')));
      await tester.pumpAndSettle();
      expect(c.value.thinking, 'xhigh');
      expect(tester.getSemantics(chip()).label, 'Thinking: Extra high');
    });

    testWidgets('only the levels offered; other levels on the live chat keep the draft', (
      tester,
    ) async {
      final c = FakeController(thinking: 'high', thinkingLevels: const ['auto', 'off', 'high']);
      await pumpChat(tester, AgentChat(controller: c, showThinking: true));
      expect(tester.getSemantics(chip()).label, 'Thinking: High');
      await open(tester);
      expect(find.byKey(const ValueKey('thinking-auto')), findsOneWidget);
      expect(find.byKey(const ValueKey('thinking-off')), findsOneWidget);
      expect(find.byKey(const ValueKey('thinking-high')), findsOneWidget);
      for (final id in ['low', 'medium', 'xhigh', 'max']) {
        expect(find.byKey(ValueKey('thinking-$id')), findsNothing, reason: id);
      }
      await tester.ensureVisible(find.byKey(const ValueKey('thinking-off')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('thinking-off')));
      await tester.pumpAndSettle();
      expect(c.value.thinking, 'off');
      // The model changed: its levels on the live chat, what was typed kept.
      await type(tester, 'a draft');
      c.setThinkingLevels(['auto', 'low', 'max']);
      await tester.pumpAndSettle();
      expect(tester.getSemantics(chip()).label, 'Thinking: Default');
      expect(tester.widget<TextField>(input).controller!.text, 'a draft');
      await open(tester);
      expect(find.byKey(const ValueKey('thinking-max')), findsOneWidget);
      expect(find.byKey(const ValueKey('thinking-off')), findsNothing);
    });

    testWidgets('the labels are the language\'s and a host\'s own', (tester) async {
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          showThinking: true,
          labels: AgentLabels.forLocale('de').withOverrides({'thinking.max': 'Volle Kraft'}),
        ),
      );
      final de = AgentLabels.forLocale('de');
      expect(de.t('thinking.xhigh'), isNot('Extra high'));
      await open(tester);
      expect(find.text(de.t('thinking.xhigh')), findsOneWidget);
      expect(find.text('Volle Kraft'), findsOneWidget);
      expect(find.text('Max'), findsNothing);
    });

    testWidgets('fewer than two levels offered: no chip, no /think', (tester) async {
      final c = FakeController(thinkingLevels: const ['auto']);
      await pumpChat(tester, AgentChat(controller: c, showThinking: true));
      expect(chip(), findsNothing);
      await type(tester, '/th');
      expect(find.text('/think'), findsNothing);
    });

    testWidgets('/think sets a level offered and ignores the rest', (tester) async {
      final c = FakeController(thinkingLevels: const ['auto', 'off', 'high', 'max']);
      await pumpChat(tester, AgentChat(controller: c, showThinking: true));
      await type(tester, '/th');
      expect(find.text('/think'), findsOneWidget);
      expect(find.text('Set thinking: auto | off | high | max'), findsOneWidget);
      await type(tester, '/think max');
      await enter(tester);
      expect(c.value.thinking, 'max');
      await type(tester, '/think low');
      await enter(tester);
      expect(c.value.thinking, 'max', reason: 'not offered');
      await type(tester, '/think OFF');
      await enter(tester);
      expect(c.value.thinking, 'off');
      expect(
        c.calls.where((x) => x.startsWith('run:')),
        isEmpty,
        reason: 'a command, not a message',
      );
    });

    testWidgets("a host's own chip wins, whatever showThinking says", (tester) async {
      final c = FakeController();
      final picked = <String>[];
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          showThinking: true,
          thinking: ComposerThinkingChip(value: 'none', onChange: picked.add),
        ),
      );
      expect(chip(), findsOneWidget);
      expect(tester.getSemantics(chip()).label, 'Thinking: No thinking');
      await open(tester);
      // The host chip's default levels: off / none / low / medium / high.
      expect(find.byKey(const ValueKey('thinking-none')), findsOneWidget);
      expect(find.byKey(const ValueKey('thinking-auto')), findsNothing);
      expect(find.byKey(const ValueKey('thinking-max')), findsNothing);
      await tester.ensureVisible(find.byKey(const ValueKey('thinking-high')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('thinking-high')));
      await tester.pumpAndSettle();
      expect(picked, ['high']);
      expect(c.value.thinking, 'auto', reason: 'the host keeps the level itself');
    });

    for (final brightness in Brightness.values) {
      testWidgets('320 px, ${brightness.name}: the chip and its open menu fit - a11y', (
        tester,
      ) async {
        final c = FakeController(thinking: 'xhigh');
        await pumpChat(
          tester,
          AgentChat(
            controller: c,
            showThinking: true,
            model: ComposerModelChip(
              label: 'A model with a long name',
              shortLabel: 'Model',
              options: const [ComposerModelOption(id: 'a', label: 'A')],
              onSelect: (_) {},
            ),
          ),
          size: const Size(320, 640),
          brightness: brightness,
        );
        expect(tester.takeException(), isNull);
        // With a model chip the level is in the same chip, as on the web: one name for both.
        final both = find.byKey(const ValueKey('model-chip'));
        expect(chip(), findsNothing);
        expect(tester.getSemantics(both).label, contains('Thinking: Extra high'));
        await a11y(tester);
        await tester.tap(both);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        // The menu is 280 px at most and scrolls (`.awr-menu`); every level can be brought on
        // the screen, a row of the web's height under a finger (10 + a line + 10) each.
        final menu = tester.getRect(find.byKey(const ValueKey('model-menu')));
        expect(menu.left, greaterThanOrEqualTo(0));
        expect(menu.right, lessThanOrEqualTo(320));
        expect(menu.top, greaterThanOrEqualTo(0));
        expect(menu.bottom, lessThanOrEqualTo(640));
        for (final id in thinkingChoices) {
          await tester.ensureVisible(find.byKey(ValueKey('thinking-$id')));
          await tester.pumpAndSettle();
          final box = tester.getRect(find.byKey(ValueKey('thinking-$id')));
          expect(box.left, greaterThanOrEqualTo(menu.left), reason: id);
          expect(box.right, lessThanOrEqualTo(menu.right), reason: id);
          expect(box.top, greaterThanOrEqualTo(menu.top), reason: id);
          expect(box.bottom, lessThanOrEqualTo(menu.bottom), reason: id);
          expect(box.height, greaterThanOrEqualTo(39), reason: id);
        }
        await a11y(tester);
      });
    }
  });

  testWidgets('the chip: the full label while it fits, the short one only when it would be cut', (
    tester,
  ) async {
    Future<void> pump(String label, double width) => pumpChat(
      tester,
      AgentChat(
        controller: FakeController(),
        model: ComposerModelChip(
          label: label,
          shortLabel: 'Auto',
          options: const [ComposerModelOption(id: 'a', label: 'A')],
          onSelect: (_) {},
        ),
      ),
      size: Size(width, 760),
    );
    // A phone with room for it: the full label, as the web's chip.
    await pump('Google AI · Auto', 390);
    expect(find.text('Google AI · Auto'), findsOneWidget);
    expect(find.text('Auto'), findsNothing);
    // No room: the short one, never a cut full one.
    await pump('A provider with a very long name indeed · Auto', 320);
    expect(find.text('Auto'), findsOneWidget);
    expect(find.textContaining('very long name'), findsNothing);
    expect(tester.takeException(), isNull);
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

/// A store whose writes of a path ending in [suffix] fail once [armed] (a full disk, say).
class _FailingStore extends MemoryVfsStore {
  _FailingStore(this.suffix);
  final String suffix;
  bool armed = false;

  @override
  Future<void> put(String key, VirtualFile file) async {
    if (armed && key.endsWith(suffix)) throw StateError('no room');
    return super.put(key, file);
  }
}
