// One composer serving several chats (`AgentComposer.chat`, `drafts`): each keeps its own text,
// attachments and notices, and what is still on its way - a file being read, an answer to a send,
// words being heard, a recording - lands in the chat it began in.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'record_test.dart' show FakeMic;
import 'voice_test.dart' show Mic;

Finder get _input => find.byKey(const ValueKey('composer-input'));
String get _box => (_input.evaluate().single.widget as TextField).controller!.text;

/// The composer of the chat [chat], moved to another by [go].
class _Host {
  _Host(this.tester, this.build);
  final WidgetTester tester;
  final AgentComposer Function(String chat, ComposerDrafts drafts) build;
  final drafts = ComposerDrafts();
  String chat = 'a';

  Widget get app => MaterialApp(home: Scaffold(body: build(chat, drafts)));

  Future<void> show() async {
    tester.view.physicalSize = const Size(1000, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(app);
    await tester.pump();
  }

  Future<void> go(String id) async {
    chat = id;
    await tester.pumpWidget(app);
    await tester.pump();
  }

  Future<void> type(String text) async {
    await tester.enterText(_input, text);
    await tester.pump();
  }

  Future<void> send() async {
    await tester.tap(find.byKey(const ValueKey('composer-send')));
    await tester.pump();
  }

  AgentComposerState get state => tester.state(find.byType(AgentComposer));
}

PickedFile _file(String name, [String mediaType = 'text/plain']) =>
    PickedFile(name: name, mediaType: mediaType, bytes: utf8.encode('words of $name'));

void main() {
  testWidgets('each chat keeps its text, attachments and notices', (tester) async {
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => 'refused for $chat',
        attachmentOptions: const ComposerAttachmentOptions(),
      ),
    );
    await host.show();
    await host.type('for a');
    await host.state.addFiles([_file('a.txt')]);
    await tester.pump();
    await host.send();
    expect(find.text('refused for a'), findsOneWidget);

    await host.go('b');
    expect(_box, isEmpty);
    expect(find.text('a.txt'), findsNothing);
    expect(find.text('refused for a'), findsNothing);
    expect(host.state.hasDraft, isTrue, reason: 'something is typed in another chat');
    await host.type('for b');

    await host.go('a');
    expect(_box, 'for a');
    expect(find.text('a.txt'), findsOneWidget);
    expect(find.text('refused for a'), findsOneWidget);
    await host.go('b');
    expect(_box, 'for b');
    expect(find.text('a.txt'), findsNothing);
  });

  testWidgets('drafts outlive the composer, and a deleted chat\'s is gone', (tester) async {
    final host = _Host(
      tester,
      (chat, drafts) =>
          AgentComposer(chat: chat, drafts: drafts, running: false, onSend: (_, _) => null),
    );
    await host.show();
    await host.type('for a');
    await tester.pumpWidget(const SizedBox());
    expect(host.drafts.isNotEmpty, isTrue);
    await tester.pumpWidget(host.app);
    await tester.pump();
    expect(_box, 'for a');

    // Deleted while shown: moving off it keeps nothing.
    host.drafts.forget('a');
    await host.go('b');
    expect(host.drafts.isNotEmpty, isFalse);
    await host.go('a');
    expect(_box, isEmpty);
  });

  testWidgets('what the app puts into a box is put once', (tester) async {
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        draft: (id: 'one', text: 'from an app'),
      ),
    );
    await host.show();
    expect(_box, 'from an app');
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(host.app);
    await tester.pump();
    expect(_box, 'from an app', reason: 'not appended again');
  });

  testWidgets('a file read after another chat is shown goes to its own', (tester) async {
    final read = Completer<ConvertedFile?>();
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        attachmentOptions: const ComposerAttachmentOptions(),
        convert: 'always',
        convertFile: (_) => read.future,
      ),
    );
    await host.show();
    final added = host.state.addFiles([_file('paper.pdf', 'application/pdf')]);
    await tester.pump();
    expect(find.byType(AwrSpinner), findsOneWidget);
    await host.go('b');
    expect(find.byType(AwrSpinner), findsNothing, reason: 'nothing is being added here');
    read.complete(const ConvertedFile(text: 'the words', name: 'paper.md'));
    await added;
    await tester.pump();
    expect(find.text('paper.md'), findsNothing);
    await host.go('a');
    expect(find.text('paper.md'), findsOneWidget);
    expect(find.byType(AwrSpinner), findsNothing);
  });

  testWidgets('drafts taken away while a file is read: it lands in the one box', (tester) async {
    final read = Completer<ConvertedFile?>();
    var each = true;
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: each ? drafts : null,
        running: false,
        onSend: (_, _) => null,
        attachmentOptions: const ComposerAttachmentOptions(),
        convert: 'always',
        convertFile: (_) => read.future,
      ),
    );
    await host.show();
    await host.type('typed');
    final added = host.state.addFiles([_file('paper.pdf', 'application/pdf')]);
    await tester.pump();
    each = false;
    await host.go('a');
    expect(_box, 'typed');
    expect(find.byType(AwrSpinner), findsOneWidget, reason: 'still being read');
    read.complete(const ConvertedFile(text: 'the words', name: 'paper.md'));
    await added;
    await tester.pump();
    expect(find.text('paper.md'), findsOneWidget);
    expect(find.byType(AwrSpinner), findsNothing);
  });

  testWidgets('a file picked after another chat is shown goes to the one it was picked for', (
    tester,
  ) async {
    final picked = Completer<List<PickedFile>>();
    var running = false;
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        // The other chat is being answered: that is not the picked file's matter.
        running: running,
        onSend: (_, _) => null,
        attachmentOptions: ComposerAttachmentOptions(pick: () => picked.future),
      ),
    );
    await host.show();
    await tester.tap(find.byKey(const ValueKey('composer-attach')));
    await tester.pump();
    running = true;
    await host.go('b');
    picked.complete([_file('a.txt')]);
    await tester.pump();
    await tester.pump();
    expect(find.text('a.txt'), findsNothing);
    running = false;
    await host.go('a');
    expect(find.text('a.txt'), findsOneWidget);
  });

  testWidgets('a paste read after another chat is shown does not land in that one', (tester) async {
    var clipboard = Completer<List<PickedFile>>();
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        attachmentOptions: ComposerAttachmentOptions(paste: () => clipboard.future),
      ),
    );
    await host.show();
    Future<void> paste() async {
      await tester.tap(_input);
      await tester.pump();
      await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyV);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
      await tester.pump();
    }

    var asked = 0;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (
      call,
    ) async {
      if (call.method == 'Clipboard.getData') asked++;
      return call.method == 'Clipboard.getData' ? {'text': 'from the clipboard'} : null;
    });
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );

    await paste();
    await host.go('b');
    clipboard.complete(const []);
    await tester.pumpAndSettle();
    expect(_box, isEmpty);
    expect(asked, 0);

    await host.go('a');
    clipboard = Completer<List<PickedFile>>();
    await paste();
    await host.go('b');
    clipboard.complete([_file('pasted.txt')]);
    await tester.pumpAndSettle();
    expect(find.text('pasted.txt'), findsNothing);
    await host.go('a');
    expect(find.text('pasted.txt'), findsOneWidget);
  });

  testWidgets('a file refused after another chat is shown says so in its own', (tester) async {
    final read = Completer<ConvertedFile?>();
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        attachmentOptions: const ComposerAttachmentOptions(),
        convert: 'always',
        convertFile: (_) => read.future,
      ),
    );
    await host.show();
    final added = host.state.addFiles([_file('paper.pdf', 'application/pdf')]);
    await host.go('b');
    read.completeError(const ConvertRefused('That paper is locked.'));
    await added;
    await tester.pump();
    expect(find.text('That paper is locked.'), findsNothing);
    await host.go('a');
    expect(find.text('That paper is locked.'), findsOneWidget);
  });

  testWidgets('a send answered after another chat is shown leaves that box alone', (tester) async {
    final answers = <Completer<String?>>[];
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => (answers..add(Completer())).last.future,
        attachmentOptions: const ComposerAttachmentOptions(),
      ),
    );
    await host.show();

    // Taken: what was sent goes from its own box only.
    await host.type('for a');
    await host.state.addFiles([_file('a.txt')]);
    await host.send();
    await host.go('b');
    await host.type('for b');
    answers[0].complete(null);
    await tester.pump();
    expect(_box, 'for b');
    await host.go('a');
    expect(_box, isEmpty);
    expect(find.text('a.txt'), findsNothing);

    // Refused: said in its own box, the words kept there.
    await host.type('again');
    await host.send();
    await host.go('b');
    answers[1].complete('It did not go.');
    await tester.pump();
    expect(find.text('It did not go.'), findsNothing);
    expect(_box, 'for b');
    await host.go('a');
    expect(find.text('It did not go.'), findsOneWidget);
    expect(_box, 'again');
  });

  testWidgets('words heard go to the chat the dictation began in', (tester) async {
    final mic = Mic();
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        speech: ComposerSpeechOptions(createRecognizer: mic.create),
      ),
    );
    await host.show();
    await tester.tap(find.byKey(const ValueKey('composer-mic')));
    await tester.pump();
    final heard = mic.last..endOnStop = false;
    heard.hear([('one', true)]);
    await tester.pump();
    expect(_box, 'one');
    heard.hear([('two and', false)], from: 0);
    await tester.pump();
    expect(find.byKey(const ValueKey('dictation-interim')), findsOneWidget);

    await host.go('b');
    expect(heard.stopped, 1, reason: 'the microphone stops with the chat');
    // Its last words, on their way, are not shown here.
    heard.hear([('two and', false)], from: 0);
    await tester.pump();
    expect(find.byKey(const ValueKey('dictation-interim')), findsNothing);
    heard.hear([('two', true)]);
    heard.end();
    await tester.pump();
    expect(_box, isEmpty);
    await host.go('a');
    expect(_box, 'one two');
  });

  testWidgets('a recording under way is finished into the chat it began in', (tester) async {
    final mic = FakeMic();
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        attachmentOptions: const ComposerAttachmentOptions(),
        voiceMessage: ComposerVoiceMessageOptions(capture: mic.create),
      ),
    );
    final voice = find.textContaining(RegExp(r'^voice-.*\.wav$'));
    await host.show();
    await tester.tap(find.byKey(const ValueKey('composer-voice')));
    await tester.pump();
    await host.go('b');
    await tester.pumpAndSettle();
    expect(mic.last.stopped, 1, reason: 'the microphone is let go');
    expect(voice, findsNothing);
    await host.go('a');
    expect(voice, findsOneWidget);
  });

  testWidgets('a microphone still being asked for is given up with the chat', (tester) async {
    final mic = FakeMic()..permission = Completer<void>();
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        attachmentOptions: const ComposerAttachmentOptions(),
        voiceMessage: ComposerVoiceMessageOptions(capture: mic.create),
      ),
    );
    await host.show();
    await tester.tap(find.byKey(const ValueKey('composer-voice')));
    await tester.pump();
    await host.go('b');
    mic.permission!.complete();
    await tester.pumpAndSettle();
    expect(mic.last.cancelled, 1);
    expect(find.byKey(const ValueKey('recording-bar')), findsNothing);
  });

  testWidgets('the run\'s time is the chat\'s own', (tester) async {
    int? began;
    int? last;
    var running = false;
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: running,
        runStartedAt: began,
        lastRunMs: last,
        onSend: (_, _) => null,
      ),
    );
    final timer = find.byKey(const ValueKey('composer-timer'));
    Finder shows(String time) => find.descendant(of: timer, matching: find.text(time));
    await host.show();
    expect(timer, findsNothing);
    running = true;
    began = DateTime.now().millisecondsSinceEpoch - 65000;
    await host.go('b');
    expect(shows('1m 5s'), findsOneWidget);
    began = DateTime.now().millisecondsSinceEpoch - 5000;
    await host.go('c');
    expect(shows('5s'), findsOneWidget);
    running = false;
    began = null;
    last = 42000;
    await host.go('d');
    expect(shows('42s'), findsOneWidget);
    last = null;
    await host.go('e');
    expect(timer, findsNothing);
  });

  testWidgets('a run that has not begun is not timed by another one', (tester) async {
    int? began;
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: true,
        runStartedAt: began,
        onSend: (_, _) => null,
      ),
    );
    final timer = find.byKey(const ValueKey('composer-timer'));
    Finder shows(String time) => find.descendant(of: timer, matching: find.text(time));
    Future<void> wait() async {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1100)));
      await tester.pump(const Duration(seconds: 1));
    }

    await host.show();
    await wait();
    expect(shows('1s'), findsOneWidget);
    // Another chat, answering too.
    await host.go('b');
    expect(shows('0s'), findsOneWidget);
    began = DateTime.now().millisecondsSinceEpoch - 65000;
    await host.go('b');
    expect(shows('1m 5s'), findsOneWidget);
    await wait();
    // Over, and the next one sent, between two frames.
    began = null;
    await host.go('b');
    expect(shows('0s'), findsOneWidget);
  });

  testWidgets('what cannot be done now is said, and nothing is done', (tester) async {
    final ran = <String>[];
    final host = _Host(
      tester,
      (chat, drafts) => AgentComposer(
        chat: chat,
        drafts: drafts,
        running: false,
        onSend: (_, _) => null,
        commands: [
          SlashCommand(name: 'compact', description: 'Compact', run: (_) async => ran.add('run')),
        ],
        undelivered: const ['left over'],
        onSendUndelivered: () => ran.add('undelivered'),
        refusalOf: (command) =>
            command == null ? const TooManyChatsRefusal(3) : const DeviceBusyRefusal(),
      ),
    );
    await host.show();
    await tester.tap(find.text('Send now'));
    await tester.pump();
    expect(find.textContaining('3 chats are answering'), findsOneWidget);
    // Typed whole, and taken from the palette.
    await host.type('/compact');
    await host.send();
    expect(find.textContaining('with the model on this device'), findsOneWidget);
    expect(_box, '/compact');
    await host.type('/comp');
    await host.send();
    expect(ran, isEmpty);
  });
}
