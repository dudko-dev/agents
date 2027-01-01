// `AgentChat` with `backgroundRuns`: a chat goes on answering while another one is read. Over a
// real controller and core with a model in the process, the chats saved over the real SQLite
// backend.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/gated_controller.dart';
import 'helpers/sqlite_backend.dart';
import 'helpers/tagged_model.dart';
import 'helpers/web_targets.dart';
import 'read_aloud_test.dart' show FakeEngine;

Finder get _input => find.byKey(const ValueKey('composer-input'));
String get _box => (_input.evaluate().single.widget as TextField).controller!.text;
Finder _row(String id) => find.byKey(ValueKey('history-$id'));
Finder _mark(String id, ChatActivity mark) =>
    find.descendant(of: _row(id), matching: find.byKey(ValueKey('chat-mark-${mark.name}')));
Finder _said(String words) => find.descendant(
  of: find.byType(MessageList),
  matching: find.textContaining(words, findRichText: true),
);

/// The chat on the screen, and what drives it.
class _Rig {
  _Rig(this.tester, this.c, this.model, this.notes, this.store, this.backend, this.chat);
  final WidgetTester tester;
  final SqliteBackend backend;
  final LocalAgentController c;
  final TaggedModel model;
  final HeldNotes notes;
  final PortChatStore store;
  final ({
    Size size,
    Brightness brightness,
    TextDirection direction,
    double textScale,
    bool still,
    Widget Function(_Rig rig)? build,
  })
  chat;

  String get shown => c.value.sessionId;

  // The store's and the core's work run on the test's clock and on the real one.
  Future<void> settle([int rounds = 8]) async {
    for (var i = 0; i < rounds; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> until(bool Function() ok, String what) async {
    for (var i = 0; i < 300; i++) {
      if (ok()) return settle(2);
      await settle(1);
    }
    fail('timed out waiting for $what');
  }

  Widget app() => MaterialApp(
    theme: ThemeData(brightness: chat.brightness),
    home: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(chat.textScale), disableAnimations: chat.still),
        child: Directionality(
          textDirection: chat.direction,
          child: Scaffold(
            body: SafeArea(
              child: chat.build?.call(this) ?? AgentChat(controller: c, history: store),
            ),
          ),
        ),
      ),
    ),
  );

  Future<void> tap(Finder finder) async {
    await tester.tap(finder);
    await settle();
  }

  Future<void> say(String text) async {
    await tester.enterText(_input, text);
    await tester.pump();
    await tap(find.byKey(const ValueKey('composer-send')));
  }

  /// Ask the chat on screen `[tag]`, and wait until its answer is being written. Its id.
  Future<String> ask(String tag, [String? words]) async {
    await say(words ?? '[$tag] go');
    await until(() => model.writing(tag), 'the answer of $tag');
    return shown;
  }

  /// The list over a narrow chat is opened first.
  Future<void> history() async {
    if (find.byKey(const ValueKey('history-new')).evaluate().isEmpty) {
      await tap(find.byKey(const ValueKey('history-toggle')));
    }
  }

  Future<void> newChat() async {
    await history();
    await tap(find.byKey(const ValueKey('history-new')));
  }

  Future<void> open(String id) async {
    await history();
    await tap(_row(id));
    expect(shown, id);
  }

  /// The answer of [tag] ends.
  Future<void> finish(String tag) async {
    model.end(tag);
    await settle();
  }

  Future<String> stored(String id) async =>
      jsonEncode((await tester.runAsync(() => store.get(id)))?.messages);

  Future<void> close() async {
    notes.releaseAll();
    await tester.pumpWidget(const SizedBox());
    c.dispose();
    await settle();
  }
}

Future<_Rig> _rig(
  WidgetTester tester, {
  BackgroundRuns? backgroundRuns = const BackgroundRuns(),
  ToolApprovalMode mode = ToolApprovalMode.autopilot,
  String provider = 'test',
  Size size = const Size(1280, 800),
  Brightness brightness = Brightness.light,
  TextDirection direction = TextDirection.ltr,
  double textScale = 1,
  bool still = false,
  Widget Function(_Rig rig)? build,
  LocalAgentController Function(AgentConfig config)? create,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.platformBrightnessTestValue = brightness;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
  final backend = SqliteBackend.open();
  addTearDown(backend.dispose);
  final model = TaggedModel(streamed: true, provider: provider);
  final notes = HeldNotes();
  final config = AgentConfig(
    model: model,
    planning: false,
    synthesize: true,
    logLevel: 'silent',
    tools: {'save_note': notes.tool},
    toolApproval: ToolApprovalConfig(mode: mode),
  );
  final c = create?.call(config) ?? LocalAgentController(config, backgroundRuns: backgroundRuns);
  final rig = _Rig(tester, c, model, notes, PortChatStore(backend), backend, (
    size: size,
    brightness: brightness,
    direction: direction,
    textScale: textScale,
    still: still,
    build: build,
  ));
  await tester.pumpWidget(rig.app());
  await rig.until(() => c.value.isReady, 'the agent');
  return rig;
}

/// A consent card of the chat on screen is waited for, and answered.
Future<void> _approve(_Rig rig) async {
  await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'a consent card');
  await rig.tap(find.byKey(ValueKey('approve-${rig.c.value.pendingApprovals.first.id}')));
}

void main() {
  testWidgets('leaving a chat stops nothing, and on return it is shown as it goes on', (
    tester,
  ) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    rig.model.push('a', 'Half');
    await rig.settle();
    expect(_said('Half'), findsOneWidget);

    await rig.newChat();
    expect(rig.shown, isNot(a));
    expect(_said('Half'), findsNothing);
    expect(rig.model.writing('a'), isTrue, reason: 'nothing is stopped');
    rig.model.push('a', ' and the rest');
    await rig.settle();
    expect(_said('the rest'), findsNothing, reason: 'not written into the chat on screen');

    await rig.open(a);
    expect(_said('Half and the rest'), findsOneWidget);
    expect(rig.c.value.isRunning, isTrue);
    rig.model.push('a', ' of it');
    await rig.settle();
    expect(_said('Half and the rest of it'), findsOneWidget, reason: 'it streams on');
    await rig.finish('a');
    await rig.until(() => !rig.c.value.isRunning, 'the run over');
    expect(await rig.stored(a), contains('Half and the rest of it'));
    await rig.close();
  });

  testWidgets('two chats answer at once, each into its own, and both are saved', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    final b = await rig.ask('b');
    rig.model.push('a', 'For a');
    rig.model.push('b', 'For b');
    await rig.settle();
    expect(_said('For b'), findsOneWidget);
    expect(_said('For a'), findsNothing);
    await rig.finish('a');
    expect(_mark(a, ChatActivity.unseen), findsOneWidget);
    expect(await rig.stored(a), contains('For a'));
    expect(await rig.stored(a), isNot(contains('For b')));
    await rig.open(a);
    expect(_said('For a'), findsOneWidget);
    expect(_said('For b'), findsNothing);
    expect(_mark(a, ChatActivity.unseen), findsNothing, reason: 'it was seen');
    expect(_mark(b, ChatActivity.working), findsOneWidget);
    await rig.finish('b');
    await rig.until(() => rig.c.value.chats[b] == ChatActivity.unseen, 'the answer of b');
    expect(await rig.stored(b), contains('For b'));
    await rig.close();
  });

  testWidgets('a mark says working, waiting and a new answer, and is read out', (tester) async {
    final rig = await _rig(tester, mode: ToolApprovalMode.askWrites);
    // (The chat on screen has no mark.)
    await rig.say('[a] go');
    await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'the card of a');
    final a = rig.shown;
    expect(_mark(a, ChatActivity.waiting), findsNothing);
    await rig.newChat();
    expect(_mark(a, ChatActivity.waiting), findsOneWidget);
    expect(
      find.descendant(
        of: _row(a),
        matching: find.bySemanticsLabel(RegExp(r'\[a\] go[\s\S]*waiting for you')),
      ),
      findsOneWidget,
    );

    await rig.open(a);
    await _approve(rig);
    await rig.until(() => rig.model.writing('a'), 'the answer of a');
    await rig.newChat();
    expect(_mark(a, ChatActivity.working), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp(r'\[a\] go[\s\S]*running')), findsOneWidget);
    await rig.finish('a');
    await rig.until(() => rig.c.value.chats[a] == ChatActivity.unseen, 'the answer of a');
    expect(_mark(a, ChatActivity.unseen), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp(r'\[a\] go[\s\S]*new answer')), findsOneWidget);

    await rig.close();
  });

  testWidgets('a run that fails unseen is marked failed, and says so', (tester) async {
    final rig = await _rig(tester);
    await rig.say('[f] go');
    await rig.until(() => rig.model.writing('f'), 'the call of f');
    final a = rig.shown;
    await rig.newChat();
    expect(_mark(a, ChatActivity.working), findsOneWidget);
    rig.model.fail('f');
    // (The answer about the step that could not be done is refused too.)
    await rig.until(() => rig.model.writing('blocked'), 'the answer after the failure');
    rig.model.fail('blocked');
    await rig.until(() => rig.c.value.chats[a] == ChatActivity.failed, 'the failure of f');
    expect(_mark(a, ChatActivity.failed), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp(r'\[f\] go[\s\S]*failed')), findsOneWidget);
    expect(rig.c.value.error, isNull, reason: 'the chat on screen did not fail');
    await rig.open(a);
    expect(_mark(a, ChatActivity.failed), findsNothing);
    await rig.close();
  });

  testWidgets('a mark takes a place kept for it: nothing moves when it appears or goes', (
    tester,
  ) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a', '[a] ${'a title longer than the row of the list ' * 3}');
    final title = find.descendant(of: _row(a), matching: find.textContaining('[a] a title'));
    final before = (row: tester.getSize(_row(a)), title: tester.getRect(title));
    await rig.newChat();
    expect(_mark(a, ChatActivity.working), findsOneWidget);
    expect(tester.getSize(_row(a)), before.row);
    expect(tester.getRect(title).size, before.title.size);
    expect(tester.getRect(title).left, before.title.left);
    await rig.finish('a');
    expect(_mark(a, ChatActivity.unseen), findsOneWidget);
    expect(tester.getRect(title).size, before.title.size);
    await rig.close();
  });

  testWidgets('without backgroundRuns the list waits for the run, with no place for a mark', (
    tester,
  ) async {
    final rig = await _rig(tester, backgroundRuns: null);
    await rig.ask('a');
    await rig.finish('a');
    await rig.until(() => !rig.c.value.isRunning, 'a over');
    final a = rig.shown;
    await rig.newChat();
    await rig.ask('b', '[b] ${'a title longer than the row of the list ' * 3}');
    final list = tester.widget<ChatHistoryList>(find.byType(ChatHistoryList));
    expect(list.disabled, isTrue);
    expect(list.marks, isNull);
    await rig.tap(_row(a));
    expect(rig.shown, isNot(a));
    await rig.finish('b');
    await rig.close();
  });

  testWidgets('consent waits in its own chat, and is answered there', (tester) async {
    final rig = await _rig(tester, mode: ToolApprovalMode.askWrites);
    await rig.say('[a] go');
    await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'the card of a');
    final a = rig.shown;
    await rig.newChat();
    expect(find.byType(ToolApprovalPrompt), findsNothing);
    await rig.say('[b] go');
    await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'the card of b');
    final b = rig.shown;
    await _approve(rig);
    await rig.until(() => rig.model.writing('b'), 'the answer of b');
    expect(rig.notes.written, ['b'], reason: 'the consent of one chat is not the other one\'s');
    await rig.finish('b');
    await rig.open(a);
    expect(find.byType(ToolApprovalPrompt), findsOneWidget);
    await _approve(rig);
    await rig.until(() => rig.model.writing('a'), 'the answer of a');
    expect(rig.notes.written, ['b', 'a']);
    await rig.finish('a');
    expect(_row(b), findsOneWidget);
    await rig.close();
  });

  testWidgets('a card of a change that folds away does not follow into another chat', (
    tester,
  ) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: AgentChat(controller: c)),
      ),
    );
    c.consent('one');
    await tester.pump();
    expect(find.byType(ToolApprovalPrompt), findsOneWidget);
    // Answered: the card folds away. Another chat is shown before it is gone.
    c.settled('one');
    await tester.pump();
    expect(find.byType(ToolApprovalPrompt), findsOneWidget);
    c.turn('two');
    await tester.pump();
    expect(find.byType(ToolApprovalPrompt), findsNothing);
  });

  testWidgets('a server\'s question of another chat is not asked here', (tester) async {
    final c = _Lanes();
    final mcp = _Asking();
    addTearDown(c.dispose);
    addTearDown(mcp.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, mcp: mcp),
        ),
      ),
    );
    await tester.pump();
    expect(find.textContaining('Question of mine', findRichText: true), findsOneWidget);
    expect(find.textContaining('Question of theirs', findRichText: true), findsNothing);

    // A host that draws them itself is given this chat's only.
    List<String>? given;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(
            controller: c,
            mcp: mcp,
            elicitationBuilder: (context, pending, fallback) {
              given = [for (final e in pending) e.id];
              return fallback;
            },
          ),
        ),
      ),
    );
    await tester.pump();
    expect(given, ['mine']);
  });

  testWidgets('"Stop all" while more than one chat is answered stops every one', (tester) async {
    final rig = await _rig(tester);
    final stopAll = find.byKey(const ValueKey('composer-stop-all'));
    await rig.ask('a');
    expect(stopAll, findsNothing, reason: 'Stop says it for one chat');
    await rig.newChat();
    expect(stopAll, findsNothing, reason: 'one chat is answered, not shown');
    await rig.ask('b');
    expect(find.descendant(of: stopAll, matching: find.text('Stop all')), findsOneWidget);
    await rig.newChat();
    expect(stopAll, findsOneWidget, reason: 'two chats answer, neither shown');
    await rig.tap(stopAll);
    expect(rig.model.writing('a'), isFalse);
    expect(rig.model.writing('b'), isFalse);
    expect(stopAll, findsNothing);
    await rig.close();
  });

  testWidgets('showStopAll false: no "Stop all"', (tester) async {
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: rig.c, history: rig.store, showStopAll: false),
    );
    await rig.ask('a');
    await rig.newChat();
    await rig.ask('b');
    expect(find.byKey(const ValueKey('composer-stop-all')), findsNothing);
    await rig.finish('a');
    await rig.finish('b');
    await rig.close();
  });

  for (final shown in [true, false]) {
    testWidgets('the chat\'s name is over a card that asks (showCardChat: $shown)', (tester) async {
      final rig = await _rig(
        tester,
        mode: ToolApprovalMode.askWrites,
        build: (rig) => AgentChat(controller: rig.c, history: rig.store, showCardChat: shown),
      );
      final name = find.byKey(const ValueKey('cards-chat'));
      expect(name, findsNothing);
      await rig.say('[a] go');
      await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'the card of a');
      await rig.until(() => _row(rig.shown).evaluate().isNotEmpty, 'the chat listed');
      expect(name, shown ? findsOneWidget : findsNothing);
      if (shown) {
        expect(tester.widget<Text>(name).data, '[a] go');
        expect(
          tester.getBottomLeft(name).dy,
          lessThan(tester.getTopLeft(find.byType(ToolApprovalPrompt)).dy),
        );
      }
      await _approve(rig);
      await rig.until(() => rig.model.writing('a'), 'the answer of a');
      expect(name, findsNothing, reason: 'nothing is asked');
      await rig.finish('a');
      await rig.close();
    });
  }

  testWidgets('a server\'s question has the chat\'s name; without several chats none does', (
    tester,
  ) async {
    final c = _Lanes();
    final mcp = _Asking();
    addTearDown(c.dispose);
    addTearDown(mcp.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, mcp: mcp),
        ),
      ),
    );
    await tester.pump();
    expect(tester.widget<Text>(find.byKey(const ValueKey('cards-chat'))).data, 'New chat');
    final one = FakeController()
      ..events([
        {'type': 'run.start', 'goal': 'go'},
      ]);
    addTearDown(one.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: one, mcp: mcp),
        ),
      ),
    );
    await tester.pump();
    // (One card at a time: the first of those asked.)
    expect(find.textContaining('Question of theirs', findRichText: true), findsOneWidget);
    expect(find.byKey(const ValueKey('cards-chat')), findsNothing);
  });

  testWidgets('a refused message names the chats that answer, and each opens', (tester) async {
    final rig = await _rig(tester, backgroundRuns: const BackgroundRuns(maxRuns: 1));
    final a = await rig.ask('a');
    await rig.newChat();
    await rig.say('[b] go');
    final refusal = find.byKey(const ValueKey('run-refusal'));
    expect(refusal, findsOneWidget);
    final open = find.byKey(ValueKey('run-refusal-open-$a'));
    expect(find.descendant(of: open, matching: find.text('Open: [a] go')), findsOneWidget);

    await rig.tap(find.descendant(of: refusal, matching: find.byType(ChatIconButton)));
    expect(refusal, findsNothing);
    expect(_box, '[b] go');
    await rig.tap(find.byKey(const ValueKey('composer-send')));
    await rig.tap(open);
    expect(rig.shown, a);
    expect(refusal, findsNothing, reason: 'said in the chat where it was tried');
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('the refusal goes by itself once a run could start', (tester) async {
    final rig = await _rig(tester, backgroundRuns: const BackgroundRuns(maxRuns: 1));
    await rig.ask('a');
    await rig.newChat();
    await rig.say('[b] go');
    expect(find.byKey(const ValueKey('run-refusal')), findsOneWidget);
    await rig.finish('a');
    await rig.until(() => rig.c.value.chats.values.contains(ChatActivity.unseen), 'a over');
    expect(find.byKey(const ValueKey('run-refusal')), findsNothing);
    expect(_box, '[b] go', reason: 'nothing is sent by itself');
    await rig.close();
  });

  testWidgets('showRunRefusal false: nothing is said, the words stay', (tester) async {
    final rig = await _rig(
      tester,
      backgroundRuns: const BackgroundRuns(maxRuns: 1),
      build: (rig) => AgentChat(controller: rig.c, history: rig.store, showRunRefusal: false),
    );
    await rig.ask('a');
    await rig.newChat();
    await rig.say('[b] go');
    expect(find.byKey(const ValueKey('run-refusal')), findsNothing);
    expect(find.textContaining('1 chat is answering'), findsNothing);
    expect(_box, '[b] go');
    expect(rig.c.value.messages, isEmpty);
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('the closed list\'s button says that a chat waits for you', (tester) async {
    final rig = await _rig(tester, mode: ToolApprovalMode.askWrites);
    final dot = find.byKey(const ValueKey('history-waiting'));
    final said = find.byKey(const ValueKey('waiting-elsewhere'));
    final toggle = find.byKey(const ValueKey('history-toggle'));
    await rig.say('[a] go');
    await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'the card of a');
    await rig.newChat();
    expect(dot, findsNothing, reason: 'the open list says it');
    expect(tester.widget<Semantics>(said).properties.label, '[a] go: waiting for you');
    await rig.tap(toggle);
    expect(dot, findsOneWidget);
    expect(tester.widget<ChatIconButton>(toggle).tooltip, 'Show chats, waiting for you');
    await rig.tap(toggle);
    await rig.open((rig.c.value.chats.keys.single));
    expect(said, findsNothing);
    await rig.close();
  });

  testWidgets('showChatActivity false: no marks, no place for them, nothing on the button', (
    tester,
  ) async {
    final rig = await _rig(
      tester,
      mode: ToolApprovalMode.askWrites,
      build: (rig) => AgentChat(controller: rig.c, history: rig.store, showChatActivity: false),
    );
    await rig.say('[a] go');
    await rig.until(() => rig.c.value.pendingApprovals.isNotEmpty, 'the card of a');
    final a = rig.shown;
    await rig.newChat();
    expect(rig.c.value.chats[a], ChatActivity.waiting);
    expect(_mark(a, ChatActivity.waiting), findsNothing);
    expect(find.byKey(const ValueKey('waiting-elsewhere')), findsNothing);
    await rig.tap(find.byKey(const ValueKey('history-toggle')));
    expect(find.byKey(const ValueKey('history-waiting')), findsNothing);
    await rig.close();
  });

  testWidgets('confirmDeleteAnswering: your own question decides', (tester) async {
    final asked = <String>[];
    var answer = false;
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(
        controller: rig.c,
        history: rig.store,
        confirmDeleteAnswering: (chat) async {
          asked.add(chat.id);
          return answer;
        },
      ),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    Finder delete() => find.descendant(of: _row(a), matching: find.byType(ChatIconButton));
    await rig.tap(delete());
    expect(asked, [a]);
    expect(find.byKey(const ValueKey('chat-delete-answering')), findsNothing);
    expect(rig.model.writing('a'), isTrue);
    expect(_row(a), findsOneWidget);
    answer = true;
    await rig.tap(delete());
    await rig.until(() => _row(a).evaluate().isEmpty, 'the row gone');
    expect(rig.model.writing('a'), isFalse);
    await rig.close();
  });

  testWidgets('showElicitation false: a server\'s question is not drawn, under either name', (
    tester,
  ) async {
    final c = _Lanes();
    final mcp = _Asking();
    addTearDown(c.dispose);
    addTearDown(mcp.dispose);
    for (final chat in [
      AgentChat(controller: c, mcp: mcp, showElicitation: false),
      // ignore: deprecated_member_use_from_same_package
      AgentChat(controller: c, mcp: mcp, showElicitations: false),
    ]) {
      expect(chat.showElicitation, isFalse);
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: chat)));
      await tester.pump();
      expect(find.textContaining('Question of mine', findRichText: true), findsNothing);
      await tester.pumpWidget(const SizedBox());
    }
    expect(AgentChat(controller: c).showElicitation, isTrue);
    expect(AgentChat(controller: c).showFilesPanel, isTrue);
  });

  testWidgets('Stop and a message sent meanwhile act on the chat shown', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    final b = await rig.ask('b');
    await tester.enterText(_input, 'and also this');
    await tester.pump();
    await rig.tap(find.byKey(const ValueKey('composer-steer')));
    expect(rig.c.value.messages.map((m) => jsonEncode(m.json)).join(), contains('and also this'));
    await rig.open(a);
    expect(rig.c.value.messages.map((m) => jsonEncode(m.json)).join(), isNot(contains('also')));
    await rig.open(b);
    await rig.tap(find.byKey(const ValueKey('composer-stop')));
    await rig.until(() => !rig.model.writing('b'), 'b stopped');
    expect(rig.model.writing('a'), isTrue, reason: 'the other chat goes on');
    await rig.close();
  });

  testWidgets('each chat keeps what is typed, and "New chat" goes back to its own', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await tester.enterText(_input, 'for a, later');
    await rig.newChat();
    final blank = rig.shown;
    expect(_box, isEmpty);
    await tester.enterText(_input, 'for a new chat');
    await rig.open(a);
    expect(_box, 'for a, later');
    await rig.newChat();
    expect(rig.shown, blank, reason: 'the new chat with nothing said is gone back to');
    expect(_box, 'for a new chat');
    // Said something: the next "New chat" is another one.
    await rig.finish('a');
    await rig.ask('b');
    await rig.newChat();
    expect(rig.shown, isNot(blank));
    expect(_box, isEmpty);
    await rig.close();
  });

  testWidgets('without a history one box keeps its text across a new chat', (tester) async {
    final actions = AgentChatActions();
    var saved = true;
    final rig = await _rig(
      tester,
      build: (rig) =>
          AgentChat(controller: rig.c, history: saved ? rig.store : null, actions: actions),
    );
    // Something said, so that "New chat" is another one.
    await rig.ask('a');
    await rig.finish('a');
    await tester.enterText(_input, 'typed and not sent');
    await rig.settle();
    // Saved chats turned off: what is on the screen stays there.
    saved = false;
    await tester.pumpWidget(rig.app());
    await rig.settle();
    expect(_box, 'typed and not sent');
    final before = rig.shown;
    actions.newChat();
    await rig.settle();
    expect(rig.shown, isNot(before));
    expect(_box, 'typed and not sent');
    expect(actions.hiddenDrafts, isFalse, reason: 'no chat to go back to holds it');
    await rig.close();
  });

  testWidgets('stopHiddenChats() stops the chats not shown, the shown one goes on', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    await rig.ask('b');
    rig.model.push('a', 'so far in a');
    await rig.settle();
    rig.c.stopHiddenChats();
    rig.c.flushHiddenChats();
    await rig.until(() => !rig.model.writing('a'), 'a stopped');
    expect(rig.model.writing('b'), isTrue);
    expect(rig.c.value.isRunning, isTrue);
    expect(await rig.stored(a), contains('so far in a'));
    await rig.finish('b');
    await rig.close();
  });

  testWidgets('each chat keeps its place: at the end, or where it was being read', (tester) async {
    final rig = await _rig(tester);
    ScrollPosition place() => tester
        .state<ScrollableState>(
          find.descendant(of: find.byType(MessageList), matching: find.byType(Scrollable)).first,
        )
        .position;
    final long = [for (var i = 0; i < 60; i++) 'line $i\n\n'].join();
    final a = await rig.ask('a');
    rig.model.push('a', long);
    await rig.finish('a');
    await rig.newChat();
    final b = await rig.ask('b');
    rig.model.push('b', long);
    await rig.finish('b');

    await rig.open(a);
    expect(place().pixels, closeTo(place().maxScrollExtent, 1));
    await tester.drag(find.byType(MessageList), const Offset(0, 500));
    await rig.settle();
    final read = place().pixels;
    expect(read, lessThan(place().maxScrollExtent - 100));

    await rig.open(b);
    expect(place().pixels, closeTo(place().maxScrollExtent, 1), reason: 'b is at its own end');
    await rig.open(a);
    expect(place().pixels, closeTo(read, 1));
    await rig.open(b);
    expect(place().pixels, closeTo(place().maxScrollExtent, 1));

    // Left at its end while it answers: what arrived unseen is shown at its end too.
    await rig.newChat();
    final c = await rig.ask('c');
    rig.model.push('c', long);
    await rig.settle();
    await tester.drag(find.byType(MessageList), const Offset(0, 500));
    await rig.settle();
    await tester.drag(find.byType(MessageList), const Offset(0, -900));
    await rig.settle();
    expect(place().pixels, closeTo(place().maxScrollExtent, 1));
    await rig.open(b);
    rig.model.push('c', long);
    await rig.settle();
    await rig.open(c);
    expect(place().pixels, closeTo(place().maxScrollExtent, 1));
    await rig.finish('c');
    await rig.close();
  });

  testWidgets('each chat shows the time of its own run', (tester) async {
    final rig = await _rig(tester);
    AgentComposer composer() => tester.widget<AgentComposer>(find.byType(AgentComposer));
    final a = await rig.ask('a');
    final began = rig.c.value.runStartedAt;
    expect(composer().runStartedAt, began);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1100)));
    await rig.newChat();
    expect(composer().runStartedAt, isNull);
    expect(find.byKey(const ValueKey('composer-timer')), findsNothing);
    await rig.open(a);
    expect(composer().runStartedAt, began);
    expect(
      find.descendant(of: find.byKey(const ValueKey('composer-timer')), matching: find.text('0s')),
      findsNothing,
      reason: 'counted from when its run began, not from when it is looked at',
    );
    await rig.finish('a');
    await rig.until(() => !rig.c.value.isRunning, 'a over');
    final took = rig.c.value.messages.last.durationMs;
    expect(composer().lastRunMs, took);
    await rig.newChat();
    expect(composer().lastRunMs, isNull);
    await rig.close();
  });

  testWidgets('a message sent or resumed is not timed by the run before it', (tester) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: AgentChat(controller: c)),
      ),
    );
    int ago(int ms) => DateTime.now().millisecondsSinceEpoch - ms;
    AgentComposer composer() => tester.widget<AgentComposer>(find.byType(AgentComposer));
    Finder shows(String time) => find.descendant(
      of: find.byKey(const ValueKey('composer-timer')),
      matching: find.text(time),
    );
    void began(String goal, int ms) => c.at({'type': 'run.start', 'goal': goal}, ago(ms));
    void over() {
      c.at({'type': 'final', 'text': 'ok'}, ago(0));
      c.status('ready');
    }

    c.status('running');
    began('one', 65000);
    await tester.pump();
    expect(shows('1m 5s'), findsOneWidget);
    over();
    c.status('running');
    c.submitted('two');
    await tester.pump();
    expect(composer().runStartedAt, isNull);
    expect(shows('0s'), findsOneWidget);
    began('two', 5000);
    await tester.pump();
    expect(shows('5s'), findsOneWidget);
    // A resume shows no new message.
    over();
    await tester.pump();
    c.status('running');
    await tester.pump();
    expect(composer().runStartedAt, isNull);
    expect(shows('0s'), findsOneWidget);
    over();
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a follow-up held at the gate: the next message stays in the box', (tester) async {
    late GatedController gated;
    final rig = await _rig(tester, create: (config) => gated = GatedController(config));
    await rig.ask('a');
    rig.c.send('[a2] more');
    gated.gate = Completer<bool>();
    await rig.finish('a');
    await rig.until(() => gated.asked.length == 2, 'the follow-up at the gate');
    expect(rig.c.value.isRunning, isFalse);
    await rig.say('later words');
    expect(_box, 'later words');
    expect(
      find.text('Not sent: the assistant is not ready. Your message is still in the box.'),
      findsOneWidget,
    );
    expect(gated.asked, ['[a] go', '[a2] more']);
    gated.gate!.complete(true);
    gated.gate = null;
    await rig.until(() => rig.model.writing('a2'), 'the follow-up');
    expect(_box, 'later words');
    await rig.finish('a2');
    await rig.close();
  });

  testWidgets('reading aloud stops when its chat is left', (tester) async {
    final engine = FakeEngine();
    final speak = createDeviceSpeaker(engine);
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(
        controller: rig.c,
        history: rig.store,
        readAloud: ReadAloudOptions(speak: speak, lang: 'en'),
      ),
    );
    final a = await rig.ask('a');
    rig.model.push('a', 'Read me.');
    await rig.finish('a');
    await rig.until(() => !rig.c.value.isRunning, 'a over');
    await rig.tap(find.text('Listen'));
    expect(engine.said, hasLength(1));
    final stops = engine.cancelled;
    await rig.newChat();
    expect(engine.cancelled, greaterThan(stops), reason: 'the reading stops');
    await rig.open(a);
    expect(find.text('Listen'), findsOneWidget, reason: 'not being read any more');
    expect(engine.said, hasLength(1), reason: 'nothing is read by itself');
    await rig.close();
  });

  testWidgets('deleting a chat that is answered says so, then stops it and deletes it', (
    tester,
  ) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    Finder delete(String id) =>
        find.descendant(of: _row(id), matching: find.byType(ChatIconButton));
    await rig.tap(delete(a));
    expect(find.byKey(const ValueKey('chat-delete-answering')), findsOneWidget);
    expect(find.textContaining('Deleting it stops the answer'), findsOneWidget);
    await rig.tap(find.text('Cancel'));
    expect(rig.model.writing('a'), isTrue);
    expect(_mark(a, ChatActivity.working), findsOneWidget);

    await rig.tap(delete(a));
    await rig.tap(find.byKey(const ValueKey('chat-delete-answering-yes')));
    await rig.until(() => _row(a).evaluate().isEmpty, 'the row gone');
    expect(rig.model.writing('a'), isFalse, reason: 'its run is stopped');
    expect(rig.c.value.chats, isEmpty);
    // Past the time a draft would be written.
    await tester.pump(const Duration(seconds: 10));
    await rig.settle();
    expect(await rig.stored(a), 'null', reason: 'not written again');
    await rig.close();
  });

  testWidgets('the chat on screen, deleted while it is answered, is asked about too', (
    tester,
  ) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.tap(find.descendant(of: _row(a), matching: find.byType(ChatIconButton)));
    await rig.tap(find.byKey(const ValueKey('chat-delete-answering-yes')));
    await rig.until(() => _row(a).evaluate().isEmpty, 'the row gone');
    expect(rig.shown, isNot(a));
    expect(rig.model.writing('a'), isFalse);
    await tester.pump(const Duration(seconds: 10));
    await rig.settle();
    expect(await rig.stored(a), 'null');
    await rig.close();
  });

  testWidgets('a chat with its answer in is deleted as ever, and its mark goes', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    await rig.finish('a');
    await rig.until(() => rig.c.value.chats[a] == ChatActivity.unseen, 'the answer of a');
    await rig.tap(find.descendant(of: _row(a), matching: find.byType(ChatIconButton)));
    expect(find.byKey(const ValueKey('chat-delete-answering')), findsNothing);
    await rig.until(() => _row(a).evaluate().isEmpty, 'the row gone');
    expect(rig.c.value.chats, isEmpty);
    await rig.close();
  });

  testWidgets('GUARD: what is written as a deleted chat is left is forgotten with it', (
    tester,
  ) async {
    final memory = MemoryStore();
    final rig = await _rig(
      tester,
      create: (config) => LocalAgentController(
        AgentConfig(
          model: config.model,
          planning: false,
          synthesize: true,
          logLevel: 'silent',
          memory: memory,
        ),
        backgroundRuns: const BackgroundRuns(),
      ),
    );
    final a = await rig.ask('a');
    await rig.finish('a');
    Future<int> kept() async => (await tester.runAsync(() => memory.load(a)))!.length;
    expect(await kept(), greaterThan(0));
    // What a conversation by voice does with what it had not written yet, as its chat is left.
    var left = false;
    rig.c.addListener(() {
      if (left || rig.shown == a) return;
      left = true;
      rig.c.record(user: 'said aloud', assistant: 'noted', sessionId: a);
    });
    await rig.tap(find.descendant(of: _row(a), matching: find.byType(ChatIconButton)));
    await rig.until(() => _row(a).evaluate().isEmpty, 'the row gone');
    await rig.settle();
    expect(left, isTrue);
    expect(await kept(), 0);
    await rig.close();
  });

  testWidgets('over the limit the box says so and keeps the words and the attachments', (
    tester,
  ) async {
    var gated = 0;
    final rig = await _rig(
      tester,
      backgroundRuns: const BackgroundRuns(maxRuns: 1),
      build: (rig) => AgentChat(
        controller: rig.c,
        history: rig.store,
        attachmentOptions: const ComposerAttachmentOptions(),
        beforeSend: (_) async {
          gated++;
          return true;
        },
      ),
    );
    await rig.ask('a');
    await rig.newChat();
    await tester.state<AgentComposerState>(find.byType(AgentComposer)).addFiles([
      PickedFile(name: 'notes.txt', mediaType: 'text/plain', bytes: utf8.encode('some notes')),
    ]);
    await rig.say('[b] go');
    expect(find.textContaining('1 chat is answering'), findsOneWidget);
    expect(_box, '[b] go');
    expect(find.text('notes.txt'), findsOneWidget);
    expect(gated, 1, reason: 'the host is not asked about a message that cannot go');
    expect(rig.c.value.messages, isEmpty);
    await rig.finish('a');
    await rig.until(() => rig.c.value.chats.values.contains(ChatActivity.unseen), 'a over');
    await rig.tap(find.byKey(const ValueKey('composer-send')));
    await rig.until(() => rig.model.writing('b'), 'the answer of b');
    expect(_box, isEmpty);
    await rig.finish('b');
    await rig.close();
  });

  testWidgets('one chat at a time on the device model: a message and /compact are refused', (
    tester,
  ) async {
    final rig = await _rig(tester, provider: 'web-llm');
    await rig.ask('a');
    await rig.newChat();
    await rig.say('[b] go');
    expect(find.textContaining('with the model on this device'), findsOneWidget);
    expect(_box, '[b] go');
    await tester.enterText(_input, '/compact');
    await tester.pump();
    await rig.tap(find.byKey(const ValueKey('composer-send')));
    expect(find.textContaining('with the model on this device'), findsOneWidget);
    expect(_box, '/compact', reason: 'not run, and not taken from the box');
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('a message not sent before another chat was opened is not sent there', (
    tester,
  ) async {
    final gate = Completer<bool>();
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(
        controller: rig.c,
        history: rig.store,
        beforeSend: (text) async => text.contains('[a]') || await gate.future,
      ),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    final blank = rig.shown;
    await rig.say('[b] go');
    await rig.open(a);
    gate.complete(true);
    await rig.settle();
    expect(rig.model.asked, isNot(contains('b')));
    expect(rig.c.value.messages.map((m) => m.content), isNot(contains('[b] go')));
    expect(_box, isEmpty, reason: 'the words are not in the other chat\'s box');
    await rig.newChat();
    expect(rig.shown, blank);
    expect(_box, '[b] go', reason: 'they wait in their own');
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('"/new" is there while a chat answers', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    // (Enter takes the command the palette highlights.)
    await tester.enterText(_input, '/ne');
    await tester.pump();
    await rig.tap(find.byKey(const ValueKey('composer-steer')));
    expect(rig.shown, isNot(a));
    expect(rig.model.writing('a'), isTrue);
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('the app put away: what every chat has so far is written', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    await rig.ask('b');
    rig.model.push('a', 'so far in a');
    rig.model.push('b', 'so far in b');
    await rig.settle(2);
    final b = rig.shown;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await rig.settle(2);
    expect(await rig.stored(a), contains('so far in a'));
    expect(await rig.stored(b), contains('so far in b'));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await rig.finish('a');
    await rig.finish('b');
    await rig.close();
  });

  testWidgets('a host saves every chat, and stops the writes while it replaces them', (
    tester,
  ) async {
    final actions = AgentChatActions();
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: rig.c, history: rig.store, actions: actions),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    final b = await rig.ask('b');
    rig.model.push('a', 'so far in a');
    rig.model.push('b', 'so far in b');
    await rig.settle(2);
    expect(await tester.runAsync(actions.save), isTrue);
    expect(await rig.stored(a), contains('so far in a'));
    expect(await rig.stored(b), contains('so far in b'));

    final thaw = actions.freeze();
    rig.model.push('a', ' and more');
    rig.model.push('b', ' and more');
    await rig.settle(2);
    rig.c.stopAll();
    await rig.settle();
    expect(await rig.stored(a), isNot(contains('and more')));
    expect(await rig.stored(b), isNot(contains('and more')));
    expect(await tester.runAsync(actions.save), isFalse);
    // Nothing was replaced after all: what was said meanwhile is written.
    thaw();
    await rig.settle();
    expect(await rig.stored(a), contains('and more'));
    expect(await rig.stored(b), contains('and more'));
    await rig.close();
  });

  testWidgets('a host is told of words typed in a chat that is not shown', (tester) async {
    final actions = AgentChatActions();
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: rig.c, history: rig.store, actions: actions),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    await rig.ask('b');
    await tester.enterText(_input, 'later');
    await tester.pump();
    expect(actions.hiddenDrafts, isFalse, reason: 'it is on the screen');
    await rig.open(a);
    expect(actions.hiddenDrafts, isTrue);
    await rig.finish('a');
    await rig.finish('b');
    await rig.close();
  });

  testWidgets('a host\'s command that sends is refused as a message is, its words kept', (
    tester,
  ) async {
    final tasks = <String>[];
    final rig = await _rig(
      tester,
      backgroundRuns: const BackgroundRuns(maxRuns: 1),
      build: (rig) => AgentChat(
        controller: rig.c,
        history: rig.store,
        commands: [
          SlashCommand(
            name: 'graph',
            description: 'Run as a graph',
            args: 'required',
            startsRun: true,
            run: (task) async => tasks.add(task),
          ),
          SlashCommand(name: 'note', description: 'A note', run: (_) async => tasks.add('note')),
        ],
      ),
    );
    await rig.ask('a');
    await rig.newChat();
    await rig.say('/graph the whole thing');
    expect(find.textContaining('1 chat is answering'), findsOneWidget);
    expect(_box, '/graph the whole thing');
    expect(tasks, isEmpty);
    // A command that sends nothing runs.
    await rig.say('/note');
    expect(tasks, ['note']);
    await rig.finish('a');
    await rig.until(() => rig.c.value.chats.values.contains(ChatActivity.unseen), 'a over');
    await rig.say('/graph the whole thing');
    expect(tasks, ['note', 'the whole thing']);
    await rig.close();
  });

  testWidgets('the chat closed: what every chat had is written', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    rig.model.push('a', 'so far in a');
    await rig.settle(2);
    await tester.pumpWidget(const SizedBox());
    await rig.settle();
    expect(await rig.stored(a), contains('so far in a'));
    await rig.close();
  });

  testWidgets('runs that end with the chat widget gone are saved by the next one', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    final b = await rig.ask('b');
    await tester.pumpWidget(const SizedBox());
    await rig.settle();
    rig.model.push('a', 'closed on a');
    rig.model.push('b', 'closed on b');
    await rig.finish('a');
    await rig.finish('b');
    await rig.until(() => !rig.c.value.isRunning, 'b over');
    await rig.until(() => rig.c.value.chats[a] == ChatActivity.unseen, 'a over');
    expect(await rig.stored(a), isNot(contains('closed on a')));
    expect(await rig.stored(b), isNot(contains('closed on b')));
    await tester.pumpWidget(rig.app());
    await rig.settle();
    expect(await rig.stored(a), contains('closed on a'));
    expect(await rig.stored(b), contains('closed on b'));
    await rig.close();
  });

  testWidgets('a chat widget with no history takes nothing from one that has it', (tester) async {
    var saving = true;
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: rig.c, history: saving ? rig.store : null),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    await tester.pumpWidget(const SizedBox());
    await rig.settle();
    rig.model.push('a', 'closed on a');
    await rig.finish('a');
    await rig.until(() => rig.c.value.chats[a] == ChatActivity.unseen, 'a over');
    saving = false;
    await tester.pumpWidget(rig.app());
    await rig.settle();
    saving = true;
    await tester.pumpWidget(rig.app());
    await rig.settle();
    expect(await rig.stored(a), contains('closed on a'));
    await rig.close();
  });

  testWidgets('another controller: the hidden chats of the one left are written first', (
    tester,
  ) async {
    final other = FakeController();
    addTearDown(other.dispose);
    var swapped = false;
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: swapped ? other : rig.c, history: rig.store),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    rig.model.push('a', 'so far in a');
    await tester.pump(const Duration(seconds: 4));
    await rig.settle();
    expect(await rig.stored(a), contains('so far in a'));
    // Only words since that write: nothing that is written at once.
    rig.model.push('a', ', and the latest');
    await rig.settle(2);
    swapped = true;
    await tester.pumpWidget(rig.app());
    await rig.settle();
    expect(await rig.stored(a), contains('and the latest'));
    await rig.close();
  });

  testWidgets('another controller and history: the new chat does not go to the old history', (
    tester,
  ) async {
    final other = FakeController()
      ..loaded(
        const LoadAction([
          {'id': 'msg-0', 'role': 'user', 'content': 'of the next account', 'pending': false},
        ]),
      );
    addTearDown(other.dispose);
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final next = PortChatStore(backend);
    var swapped = false;
    final rig = await _rig(
      tester,
      build: (rig) =>
          AgentChat(controller: swapped ? other : rig.c, history: swapped ? next : rig.store),
    );
    final a = await rig.ask('a');
    await rig.newChat();
    rig.model.push('a', 'so far in a');
    await rig.settle(2);
    swapped = true;
    await tester.pumpWidget(rig.app());
    await rig.settle();
    expect(await rig.stored(a), contains('so far in a'));
    final had = (await tester.runAsync(() => rig.store.list()))!;
    expect([for (final chat in had) chat.id], isNot(contains(other.value.sessionId)));
    await rig.close();
  });

  testWidgets('"New chat" is a new one once something was said, saved or not yet', (tester) async {
    final rig = await _rig(tester);
    await rig.newChat();
    // A store that takes its time: the chat said now is not in the list yet.
    final slow = Completer<void>();
    rig.backend.interceptor = (op, args) => op == 'messages.saveChat'
        ? slow.future.then((_) {
            rig.backend.interceptor = null;
            return rig.backend.call(op, args);
          })
        : null;
    final a = await rig.ask('a');
    await rig.newChat();
    expect(rig.shown, isNot(a));
    expect(rig.c.value.messages, isEmpty);
    expect(rig.c.value.chats, {a: ChatActivity.working});
    slow.complete();
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('a chat of another controller is saved too while it is not shown', (tester) async {
    final model = TaggedModel(streamed: true);
    final other = LocalAgentController(
      AgentConfig(
        model: model,
        planning: false,
        synthesize: true,
        logLevel: 'silent',
        tools: {'save_note': HeldNotes().tool},
        toolApproval: ToolApprovalConfig(mode: ToolApprovalMode.autopilot),
      ),
      backgroundRuns: const BackgroundRuns(),
    );
    addTearDown(other.dispose);
    var swapped = false;
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: swapped ? other : rig.c, history: rig.store),
    );
    swapped = true;
    await tester.pumpWidget(rig.app());
    await rig.until(() => other.value.isReady, 'the other agent');
    final a = other.value.sessionId;
    await rig.say('[a] go');
    await rig.until(() => model.writing('a'), 'the answer');
    await rig.newChat();
    model.push('a', 'from the other one');
    model.end('a');
    await rig.until(() => other.value.chats[a] == ChatActivity.unseen, 'its end');
    await rig.settle();
    expect(await rig.stored(a), contains('from the other one'));
    await rig.close();
  });

  testWidgets('a chat opened while it is answered is still written before the app is put away', (
    tester,
  ) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await rig.newChat();
    // Said unseen, and not yet due to be written.
    rig.model.push('a', 'said meanwhile');
    await rig.settle(2);
    await rig.open(a);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await rig.settle();
    expect(await rig.stored(a), contains('said meanwhile'));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('a chat being answered opens at once, whatever its history takes', (tester) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final history = _Slow(PortChatStore(backend));
    const id = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
    await tester.runAsync(
      () => history.inner.save(id, [
        {'id': 'u', 'role': 'user', 'content': 'an older chat'},
      ]),
    );
    c.marks = {id: 'working'};
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: history),
        ),
      ),
    );
    Future<void> settle() async {
      for (var i = 0; i < 8; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    await settle();
    c.turn('one');
    await settle();
    history.gate = Completer<void>();
    await tester.tap(_row(id));
    await tester.pump();
    expect(c.session, id);
    history.gate!.complete();
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('deleting a chat takes what was typed in it', (tester) async {
    final rig = await _rig(tester);
    final a = await rig.ask('a');
    await tester.enterText(_input, 'half a thought');
    await rig.newChat();
    await rig.finish('a');
    final composer = tester.state<AgentComposerState>(find.byType(AgentComposer));
    expect(composer.hasDraft, isTrue);
    await rig.tap(find.descendant(of: _row(a), matching: find.byType(ChatIconButton)));
    await rig.until(() => _row(a).evaluate().isEmpty, 'the row gone');
    expect(composer.hasDraft, isFalse);
    await rig.close();
  });

  testWidgets('other chats (another history): nothing typed before is kept', (tester) async {
    final empty = SqliteBackend.open();
    addTearDown(empty.dispose);
    final other = PortChatStore(empty);
    var swapped = false;
    final rig = await _rig(
      tester,
      build: (rig) => AgentChat(controller: rig.c, history: swapped ? other : rig.store),
    );
    await rig.ask('a');
    await tester.enterText(_input, 'for the chats before');
    await rig.newChat();
    expect(tester.state<AgentComposerState>(find.byType(AgentComposer)).hasDraft, isTrue);
    swapped = true;
    await tester.pumpWidget(rig.app());
    await rig.settle();
    expect(tester.state<AgentComposerState>(find.byType(AgentComposer)).hasDraft, isFalse);
    await rig.finish('a');
    await rig.close();
  });

  testWidgets('a chat that could not be saved opens while another is answered', (tester) async {
    final rig = await _rig(tester);
    final reported = <Object>[];
    final before = FlutterError.onError;
    FlutterError.onError = (details) => reported.add(details.exception);
    String? failing;
    rig.backend.interceptor = (op, args) =>
        op == 'messages.saveChat' && failing != null && '$args'.contains(failing)
        ? Future<Object?>.error(StorageError('invalid_argument', 'the disk is full'))
        : null;
    failing = rig.shown;
    final b = await rig.ask('b');
    expect(b, failing);
    await rig.finish('b');
    await rig.until(() => !rig.c.value.isRunning, 'b over');
    await rig.newChat();
    await rig.ask('a');
    await rig.open(b);
    expect(_said('[b] go'), findsOneWidget);
    failing = null;
    await rig.finish('a');
    await rig.close();
    FlutterError.onError = before;
    expect(reported, everyElement(isA<StorageError>()));
    expect(reported, isNotEmpty);
  });

  testWidgets('the chat the app names while it is answered is shown as it is', (tester) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    const id = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
    // (Answered, and no record of it yet.)
    c.marks = {id: 'working'};
    String? named;
    Widget app() => MaterialApp(
      home: Scaffold(
        body: AgentChat(controller: c, history: PortChatStore(backend), chatId: named),
      ),
    );
    Future<void> settle() async {
      for (var i = 0; i < 8; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    await tester.pumpWidget(app());
    await settle();
    named = id;
    await tester.pumpWidget(app());
    await settle();
    expect(c.session, id);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a chat picked while this one is answered opens though it goes on', (tester) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final history = _Slow(PortChatStore(backend));
    const id = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
    await tester.runAsync(
      () => history.inner.save(id, [
        {'id': 'u', 'role': 'user', 'content': 'an older chat'},
      ]),
    );
    Future<void> settle() async {
      for (var i = 0; i < 8; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: history),
        ),
      ),
    );
    await settle();
    c.turn('one');
    c.status('running');
    c.submitted('go');
    await settle();
    history.gate = Completer<void>();
    await tester.tap(_row(id));
    await tester.pump();
    // The run on screen goes on while the picked chat is read.
    c.events([
      {'type': 'run.start', 'goal': 'go'},
    ]);
    await settle();
    history.gate!.complete();
    await settle();
    expect(c.session, id);
    await tester.pumpWidget(const SizedBox());
  });

  for (final said in ['a new message', 'words put into the run']) {
    testWidgets('a slow read does not leave the chat after $said', (tester) async {
      final c = _Lanes();
      addTearDown(c.dispose);
      final backend = SqliteBackend.open();
      addTearDown(backend.dispose);
      final history = _Slow(PortChatStore(backend));
      const id = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
      await tester.runAsync(
        () => history.inner.save(id, [
          {'id': 'u', 'role': 'user', 'content': 'an older chat'},
        ]),
      );
      Future<void> settle() async {
        for (var i = 0; i < 8; i++) {
          await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
          await tester.pump(const Duration(milliseconds: 50));
        }
      }

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: AgentChat(controller: c, history: history),
          ),
        ),
      );
      await settle();
      c.turn('one');
      c.status('running');
      c.events([
        {'type': 'run.start', 'goal': 'go'},
      ]);
      await settle();
      history.gate = Completer<void>();
      await tester.tap(_row(id));
      await tester.pump();
      if (said == 'a new message') {
        c.events([
          {'type': 'final', 'text': 'ok'},
        ]);
        c.status('ready');
        c.status('running');
        c.submitted('and more');
      } else {
        c.events([
          {'type': 'message.queued', 'id': 'q1', 'text': 'and more'},
        ]);
      }
      await settle();
      history.gate!.complete();
      await settle();
      expect(c.session, 'one');
      await tester.pumpWidget(const SizedBox());
    });
  }

  testWidgets('a slow retry of a held chat does not leave the chat after a new message', (
    tester,
  ) async {
    final rig = await _rig(tester);
    final reported = <Object>[];
    final before = FlutterError.onError;
    FlutterError.onError = (details) => reported.add(details.exception);
    String? failing;
    Completer<void>? slow;
    rig.backend.interceptor = (op, args) {
      if (op != 'messages.saveChat' || failing == null || !'$args'.contains(failing)) return null;
      final wait = slow;
      return wait == null
          ? Future<Object?>.error(StorageError('invalid_argument', 'the disk is full'))
          : wait.future.then((_) {
              rig.backend.interceptor = null;
              return rig.backend.call(op, args);
            });
    };
    // (Restored before a failed check is reported, which would else hang the run.)
    addTearDown(() => FlutterError.onError = before);
    failing = rig.shown;
    final b = await rig.ask('b');
    await rig.finish('b');
    await rig.until(() => !rig.c.value.isRunning, 'b over');
    await rig.newChat();
    final a = await rig.ask('a');
    slow = Completer<void>();
    await rig.history();
    await rig.tap(_row(b));
    expect(rig.shown, a, reason: 'being saved first');
    await rig.finish('a');
    await rig.until(() => !rig.c.value.isRunning, 'a over');
    await rig.ask('a2');
    slow.complete();
    await rig.settle();
    final shown = rig.shown;
    await rig.finish('a2');
    await rig.close();
    FlutterError.onError = before;
    expect(shown, a);
    expect(reported, everyElement(isA<StorageError>()));
  });

  testWidgets('deleting a chat stops what answers in it and forgets it', (tester) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final store = PortChatStore(backend);
    const id = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
    await tester.runAsync(
      () => store.save(id, [
        {'id': 'u', 'role': 'user', 'content': 'an older chat'},
      ]),
    );
    Future<void> settle() async {
      for (var i = 0; i < 8; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: store),
        ),
      ),
    );
    await settle();
    c.turn('one');
    await settle();
    await tester.tap(find.descendant(of: _row(id), matching: find.byType(ChatIconButton)));
    await settle();
    expect(c.calls.where((x) => x.startsWith('stop') || x.startsWith('forget')), [
      'stopSession:$id',
      'forgetSession:$id',
    ]);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a limit reached while a message was on its way is said, nothing is run', (
    tester,
  ) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(
            controller: c,
            beforeSend: (_) async {
              c.refuse = const TooManyChatsRefusal(3);
              return true;
            },
          ),
        ),
      ),
    );
    await tester.enterText(_input, 'go');
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('composer-send')));
    await tester.pump();
    await tester.pump();
    expect(find.textContaining('3 chats are answering'), findsOneWidget);
    expect(c.calls.where((x) => x.startsWith('run:')), isEmpty);
    expect(_box, 'go');
  });

  testWidgets('words not delivered are not sent on over the limit', (tester) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: AgentChat(controller: c)),
      ),
    );
    c.refuse = const TooManyChatsRefusal(3);
    c.undelivered(['left over']);
    await tester.pump();
    await tester.tap(find.text('Send now'));
    await tester.pump();
    expect(find.textContaining('3 chats are answering'), findsOneWidget);
    expect(c.calls, isNot(contains('sendUndelivered')));
  });

  testWidgets("compacting is the chat's own, and is not offered where it would be refused", (
    tester,
  ) async {
    final c = _Lanes();
    addTearDown(c.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: AgentChat(controller: c, showContext: 1000)),
      ),
    );
    final compact = find.byKey(const ValueKey('context-compact'));
    final working = find.descendant(of: compact, matching: find.byType(AwrSpinner));
    await tester.tap(compact);
    await tester.pump();
    expect(working, findsOneWidget);
    c.turn('two');
    await tester.pump();
    expect(working, findsNothing);
    c.turn('one');
    await tester.pump();
    expect(working, findsOneWidget);
    c.compacted!.complete(null);
    await tester.pump();
    await tester.pump();
    expect(working, findsNothing);
    c.refuse = const DeviceBusyRefusal();
    c.turn('two');
    await tester.pump();
    expect(compact, findsNothing);
  });

  testWidgets('a place in a transcript holds by its message when what stands above it changes', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 600) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = FakeController();
    addTearDown(c.dispose);
    // (Far more than a view and what is laid out around it hold.)
    List<Json> said(String first) => [
      for (var i = 0; i < 160; i++)
        {'id': 'm$i', 'role': 'user', 'content': i == 0 ? first : 'message $i'},
    ];
    TranscriptPlace? place;
    Widget app(TranscriptPlace? from) => MaterialApp(
      home: Scaffold(
        body: MessageList(state: c.value, place: from, onPlace: (p) => place = p),
      ),
    );
    c.loaded(LoadAction(said('message 0')));
    await tester.pumpWidget(app(null));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(MessageList), const Offset(0, 900));
    await tester.pumpAndSettle();
    final read = place!;
    expect(read.following, isFalse);
    final anchor = find.byKey(ValueKey(read.message!));
    final at = tester.getTopLeft(anchor).dy;

    await tester.pumpWidget(const SizedBox());
    c.loaded(LoadAction(said('message 0${'\nand more' * 4}')));
    await tester.pumpWidget(app(read));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(anchor).dy, closeTo(at, 1));
  });

  for (final (name, size) in const [
    ('320 px', Size(320, 640)),
    ('390 px', Size(390, 844)),
    ('a phone on its side', Size(844, 390)),
  ]) {
    for (final brightness in Brightness.values) {
      for (final direction in TextDirection.values) {
        testWidgets('marks at $name, ${brightness.name}, ${direction.name}, large text', (
          tester,
        ) async {
          final rig = await _rig(
            tester,
            size: size,
            brightness: brightness,
            direction: direction,
            textScale: 2,
          );
          final a = await rig.ask('a', '[a] ${'a long title ' * 6}');
          await rig.newChat();
          await rig.history();
          expect(_mark(a, ChatActivity.working), findsOneWidget);
          final row = tester.getRect(_row(a));
          final mark = tester.getRect(_mark(a, ChatActivity.working));
          expect(row.contains(mark.topLeft) && row.contains(mark.bottomRight), isTrue);
          // (Over a narrow chat the shade that closes the list has no name of its own.)
          if (size.width >= 760) {
            await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
          }
          await expectLater(tester, meetsGuideline(textContrastGuideline));
          await expectLater(tester, meetsGuideline(webTapTargetGuideline));
          await rig.finish('a');
          await rig.close();
        });
      }
    }
  }

  testWidgets('with reduced motion a mark comes and goes without moving', (tester) async {
    final rig = await _rig(tester, still: true);
    final a = await rig.ask('a');
    await rig.newChat();
    final at = tester.getRect(_mark(a, ChatActivity.working));
    final turn = tester
        .widgetList(find.descendant(of: _row(a), matching: find.byType(RotationTransition)))
        .length;
    await tester.pump(const Duration(milliseconds: 225));
    expect(tester.getRect(_mark(a, ChatActivity.working)), at);
    expect(tester.hasRunningAnimations, isFalse, reason: 'the spinner stands still ($turn)');
    await rig.finish('a');
    await rig.close();
  });
}

/// A history whose reads of a chat wait when told.
class _Slow implements ChatHistory {
  _Slow(this.inner);
  final PortChatStore inner;
  Completer<void>? gate;

  @override
  Future<ChatRecord?> get(String id) async {
    await gate?.future;
    return inner.get(id);
  }

  @override
  Future<List<ChatRecord>> list() => inner.list();
  @override
  Stream<List<ChatRecord>> watch() => inner.watch();
  @override
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  }) => inner.save(id, messages, totalUsage: totalUsage, source: source, now: now);
  @override
  Future<void> rename(String id, String title) => inner.rename(id, title);
  @override
  Future<void> delete(String id) => inner.delete(id);
  @override
  Future<void> clear() => inner.clear();
}

/// A controller with other chats: the one shown, what it asks and what it refuses are set by the
/// test.
class _Lanes extends FakeController {
  String session = 'one';
  Map<String, String> marks = const {};
  RunRefusal? refuse;
  Completer<CompactResult?>? compacted;

  @override
  RunRefusal? runRefusal([RefusedWork of = RefusedWork.run]) => refuse;

  @override
  Future<CompactResult?> compact() => (compacted = Completer()).future;

  @override
  Future<void> stopSession(String sessionId) async => calls.add('stopSession:$sessionId');

  @override
  Future<void> forgetSession(String sessionId) async => calls.add('forgetSession:$sessionId');

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) =>
      turn(sessionId, messages);

  @override
  BackgroundRuns get backgroundRuns => const BackgroundRuns();

  @override
  bool asksShownChat(String id) => id == 'mine';

  @override
  Map<String, Object?> snapshotOf(Map<String, Object?> s) => {
    ...super.snapshotOf(s),
    'sessionId': session,
    'chats': marks,
  };

  /// A change of the app waits for consent.
  void consent(String id) {
    status('running');
    events([
      {'type': 'run.start', 'goal': 'go'},
      {
        'type': 'tool.approval-requested',
        'id': id,
        'name': 'set_app_setting',
        'input': <String, Object?>{},
        'readOnly': false,
        'change': {
          'kind': 'setting',
          'id': 'appearance',
          'label': 'Appearance',
          'from': {'value': 'light', 'text': 'Light'},
          'to': {'value': 'dark', 'text': 'Dark'},
        },
      },
    ]);
  }

  void settled(String id) => events([
    {'type': 'tool.approval-resolved', 'id': id, 'approved': true},
  ]);

  void undelivered(List<String> words) => apply(UndeliveredAction(words));

  /// A message sent whose run has not begun.
  void submitted(String goal) => apply(SubmittedAction(goal));

  /// An event of the run at [time].
  void at(Json event, int time) => apply(EventAction(event, at: time));

  void turn(String id, [List<Json>? messages]) {
    session = id;
    apply(LoadAction(messages ?? const []));
  }
}

class _Asking extends McpServers {
  _Asking() : super(vault: MemoryVaultForTests(), redirectUrl: 'dudkoagent://oauth/callback');

  @override
  List<PendingElicitation> get pendingElicitations => [
    for (final id in ['theirs', 'mine'])
      PendingElicitation(
        McpElicitationRequest(
          id: id,
          server: 'server',
          tool: 'tool',
          mode: 'form',
          message: 'Question of $id',
          requestedSchema: const {'type': 'object', 'properties': <String, Object?>{}},
        ),
        null,
      ),
  ];
}
