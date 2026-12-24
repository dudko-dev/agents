// The saved chat bound to the app (`ChatBinding`, a port of agent-web-ui's `createChatBinding`):
// the app names a chat (a deep link of its own routing), the chat opens it when it is on this
// device and says so in words when it is not - nothing created -, and tells the app which saved
// chat is shown, with why. A value that is not a chat id is never read. And `AgentChat`'s
// `chatId` / `onChatChange` on a real store.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/fake_controller.dart';

const a = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
const b = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
const absent = '5ac16217-8e5d-41df-b293-6f708192a3b4';
const fresh = '2d9e3f84-5b2a-4eac-9f60-3c4d5e6f7081';
const fresh2 = '3eaf4095-6c3b-4fbd-a071-4d5e6f708192';

/// A stand-in history: what is saved, what is open, `open` / `newChat` as `AgentChat` does.
class _History {
  _History(List<String> saved, this.current) : store = {...saved} {
    binding = ChatBinding(
      open: (id) async {
        reads.add(id);
        if (!store.contains(id)) return false;
        current = id;
        push();
        return true;
      },
      newChat: () {
        current = fresh2;
        push();
      },
      onChange: (id, cause) => changes.add((id, cause)),
    );
  }
  final Set<String> store;
  String current;
  bool loading = false;
  final reads = <String>[];
  final changes = <(String?, String)>[];
  late final ChatBinding binding;

  void push() =>
      binding.update(ChatBindingView(loading: loading, currentId: current, saved: store.contains));
}

Future<void> tick() => Future<void>.delayed(Duration.zero);

/// A controller whose session follows `loadChat` (the fake's is fixed).
class _SessionController extends FakeController {
  String session = fresh;

  @override
  Json snapshotOf(Json s) => {...super.snapshotOf(s), 'sessionId': session};

  @override
  void reset() {
    super.reset();
    apply(const ResetAction());
  }

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    super.loadChat(sessionId, messages: messages, totalUsage: totalUsage);
    session = sessionId;
    apply(LoadAction(messages ?? const []));
  }
}

void main() {
  test('the chat-id rule: a lower-case UUID or the legacy shape, exactly', () {
    for (final id in [a, 'chat-lx3k2m1a-9f8e7d6c', newChatId(), 'chat-a-b']) {
      expect(isChatId(id), isTrue, reason: id);
    }
    for (final id in <Object?>[
      a.toUpperCase(),
      '$a ',
      '$a\n',
      '$a/',
      '../$a',
      'chat-',
      'chat-ABC-def',
      '<img src=x>',
      'a' * (maxChatId + 1),
      '',
      null,
      42,
    ]) {
      expect(isChatId(id), isFalse, reason: '$id');
    }
  });

  test('open by id once the list is read; an absent id is said, nothing created', () async {
    final h = _History([a, b], fresh)..loading = true;
    h.push();
    h.binding.request(a);
    expect(h.binding.opening, isTrue);
    await tick();
    expect(h.reads, isEmpty, reason: 'nothing is read before the list is');
    h.loading = false;
    h.push();
    await tick();
    expect(h.current, a);
    expect(h.changes, isEmpty);
    h.binding.request(absent);
    await tick();
    expect(h.binding.notHere, isTrue);
    expect(h.current, a, reason: 'the chat shown stays');
    expect(h.store, {a, b}, reason: 'nothing saved');
    expect(h.changes, [(a, ChatChangeCause.notHere)]);
    h.binding.dismiss();
    expect(h.binding.notHere, isFalse);
  });

  test('hostile ids are ignored: never read, nothing said', () async {
    final h = _History([a], fresh);
    h.push();
    for (final v in <Object?>['../../etc', a.toUpperCase(), '__proto__', '<script>', 42]) {
      h.binding.request(v);
    }
    await tick();
    expect(h.reads, isEmpty);
    expect(h.binding.notHere, isFalse);
    expect(h.changes, isEmpty);
  });

  test('the causes: pick, new, saved, delete, other', () async {
    final h = _History([a, b], fresh);
    h.push();
    h.binding.intend(ChatChangeCause.pick, b);
    h.current = b;
    h.push();
    h.binding.intend(ChatChangeCause.newChat);
    h.current = fresh;
    h.push();
    h.store.add(fresh);
    h.push();
    h.binding.intend(ChatChangeCause.delete, fresh);
    h.store.remove(fresh);
    h.current = fresh2;
    h.push();
    h.binding.intend(ChatChangeCause.pick, a);
    h.current = a;
    h.push();
    h.store.remove(a);
    h.push();
    expect(h.changes, [
      (b, ChatChangeCause.pick),
      (null, ChatChangeCause.newChat),
      (fresh, ChatChangeCause.saved),
      (null, ChatChangeCause.delete),
      (a, ChatChangeCause.pick),
      (null, ChatChangeCause.other),
    ]);
  });

  test('null after an id is a new chat; a person move wins over a read under way', () async {
    final h = _History([a], a);
    h.push();
    h.binding.request(null);
    expect(h.current, a, reason: 'no id named yet');
    h.binding.request(a);
    await tick();
    h.binding.request(null);
    expect(h.current, fresh2);
    final slow = Completer<bool>();
    final s = ChatBinding(open: (_) => slow.future, newChat: () {});
    s.update(ChatBindingView(loading: false, currentId: fresh, saved: (_) => false));
    s.request(absent);
    s.intend(ChatChangeCause.newChat);
    slow.complete(false);
    await tick();
    expect(s.notHere, isFalse, reason: 'the stale miss is not said');
    s.dispose();
  });

  Future<(ChatStore, Database)> storeWith(WidgetTester tester) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final store = ChatStore(db!);
    await tester.runAsync(() async {
      // Times of their own: saved in one millisecond the two tie, and the older one's id sorts
      // first, as the latest chat.
      final before = DateTime.now().millisecondsSinceEpoch - 2;
      for (final (at, id, text) in [(before, a, 'older topic'), (before + 1, b, 'newer topic')]) {
        await store.save(id, [
          {'id': '$id-0', 'role': 'user', 'content': text},
          {'id': '$id-1', 'role': 'assistant', 'content': 'Noted.'},
        ], now: () => at);
      }
    });
    return (store, db);
  }

  Future<void> pump(WidgetTester tester, Widget chat) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: chat)));
  }

  // The store's reads run on the test's clock and on the real one: both are let go.
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  testWidgets('AgentChat opens the chat the app names, and tells the person moves', (tester) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    final changes = <(String?, String)>[];
    Widget chat(String? id) => AgentChat(
      controller: c,
      history: store,
      chatId: id,
      onChatChange: (id, cause) => changes.add((id, cause)),
    );
    await pump(tester, chat(a));
    await settle(tester);
    expect(c.calls, contains('load:$a'));
    expect(find.text('older topic'), findsNWidgets(2), reason: 'the list and the transcript');
    expect(changes, isEmpty);
    // The app names another.
    await pump(tester, chat(b));
    await settle(tester);
    expect(c.session, b);
    // The person's moves.
    await tester.tap(find.text('older topic'));
    await settle(tester);
    expect(changes.last, (a, ChatChangeCause.pick));
    await tester.tap(find.text('New chat'));
    await settle(tester);
    expect(changes.last, (null, ChatChangeCause.newChat));
    expect(tester.takeException(), isNull);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat: "/new" is the New chat button where chats are saved - the old chat '
      'stays whole, the next message goes into a new one', (tester) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    final changes = <(String?, String)>[];
    await pump(
      tester,
      AgentChat(
        controller: c,
        history: store,
        onChatChange: (id, cause) => changes.add((id, cause)),
      ),
    );
    await settle(tester);
    expect(c.session, b, reason: 'the latest chat opened');
    final before = await tester.runAsync(() => store.get(b));
    final input = find.byKey(const ValueKey('composer-input'));
    final palette = find.byKey(const ValueKey('command-palette'));
    Future<void> slashNew() async {
      await tester.enterText(input, '/new');
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await settle(tester);
    }

    // A run under way, as the button: not offered, nothing cleared.
    c.status('running');
    await settle(tester);
    await tester.enterText(input, '/new');
    await tester.pump();
    expect(find.descendant(of: palette, matching: find.text('/new')), findsNothing);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await settle(tester);
    expect(c.session, b);
    expect(c.calls, isNot(contains('reset')));
    expect(c.calls, isNot(contains('send:/new')));
    c.status('ready');
    await settle(tester);
    await tester.enterText(input, '/new');
    await tester.pump();
    expect(find.descendant(of: palette, matching: find.text('New chat')), findsOneWidget);
    await slashNew();
    expect(c.calls, isNot(contains('reset')));
    expect(c.session, isNot(b));
    expect(isChatId(c.session), isTrue);
    expect(changes.last, (null, ChatChangeCause.newChat));
    // The next message.
    c.events([
      {'type': 'run.start', 'goal': 'next topic'},
    ]);
    await settle(tester);
    final after = await tester.runAsync(() => store.get(b));
    expect(jsonEncode(after!.messages), jsonEncode(before!.messages), reason: 'the old chat');
    final next = await tester.runAsync(() => store.get(c.session));
    expect(jsonEncode(next!.messages), contains('next topic'));
    expect(jsonEncode(next.messages), isNot(contains('newer topic')));
    expect((await tester.runAsync(store.list))!, hasLength(3));
    expect(tester.takeException(), isNull);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat over a server with saved chats: "/new" is New chat there too - the chat '
      'kept, the session forgotten, the app told', (tester) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final store = ChatStore(db!);
    final stream = StreamController<List<int>>();
    final client = MockClient.streaming((req, body) async {
      await body.drain<void>();
      final headers = {'agent-protocol-version': '1', 'content-type': 'application/json'};
      if (req.method == 'GET') {
        return http.StreamedResponse(stream.stream, 200, headers: headers);
      }
      final created = req.url.path == '/sessions';
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode(created ? {'sessionId': fresh} : {}))),
        created ? 201 : 202,
        headers: headers,
      );
    });
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: client,
      newMessageId: () => 'm0',
    );
    final changes = <(String?, String)>[];
    await pump(
      tester,
      AgentChat(
        controller: c,
        history: store,
        // The chats are saved whether their list is shown or not.
        showHistory: false,
        onChatChange: (id, cause) => changes.add((id, cause)),
      ),
    );
    await settle(tester);
    unawaited(c.run('a server topic'));
    await settle(tester);
    const turn = {
      'turn': 1,
      'messageIds': ['m0'],
    };
    for (final (id, event) in [
      ('1:0:0', {'type': 'turn.started', ...turn, 'input': 'a server topic'}),
      ('1:0:1', {'type': 'turn.ended', ...turn, 'status': 'completed', 'text': 'Noted.'}),
    ]) {
      stream.add(utf8.encode('id: $id\ndata: ${jsonEncode({'event': event})}\n\n'));
    }
    await settle(tester);
    expect(c.value.isRunning, isFalse);
    expect(c.value.sessionId, fresh);
    await tester.enterText(find.byKey(const ValueKey('composer-input')), '/new');
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await settle(tester);
    expect(c.value.sessionId, isEmpty);
    expect(c.value.messages, isEmpty);
    expect(changes.last, (null, ChatChangeCause.newChat));
    final kept = await tester.runAsync(() => store.get(fresh));
    expect(jsonEncode(kept!.messages), contains('a server topic'));
    expect(tester.takeException(), isNull);
    c.dispose();
    unawaited(stream.close());
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat: a chat not on this device is said in words; nothing is created', (
    tester,
  ) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    final changes = <(String?, String)>[];
    await pump(
      tester,
      AgentChat(
        controller: c,
        history: store,
        chatId: absent,
        onChatChange: (id, cause) => changes.add((id, cause)),
      ),
    );
    await settle(tester);
    expect(find.textContaining('This chat is not on this device'), findsOneWidget);
    expect(c.calls.where((x) => x.startsWith('load:')), isEmpty);
    expect((await tester.runAsync(store.list))!.map((r) => r.id), [b, a]);
    expect(changes, [(null, ChatChangeCause.notHere)]);
    await tester.tap(find.byTooltip('Dismiss'));
    await tester.pump();
    expect(find.textContaining('This chat is not on this device'), findsNothing);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat: a host that hands a NEW ChatStore of the same database each build '
      'keeps the person\'s pick (the chat is not bound again)', (tester) async {
    final (_, db) = await storeWith(tester);
    final c = _SessionController();
    // The app's way: `history: ChatStore(db)` written in its build, so a new instance each frame.
    Widget chat() => AgentChat(controller: c, history: ChatStore(db), chatId: a);
    await pump(tester, chat());
    await settle(tester);
    expect(c.session, a);
    await tester.tap(find.text('newer topic'));
    await settle(tester);
    expect(c.session, b, reason: 'the row picked is open');
    // The app builds again (it does on every change of its controller): the same chat stays.
    for (var i = 0; i < 3; i++) {
      await pump(tester, chat());
      await settle(tester);
    }
    expect(c.session, b, reason: 'a rebuild of the host never opens another chat');
    expect(c.calls.where((x) => x.startsWith('load:')).toList(), ['load:$a', 'load:$b']);
    expect(ChatStore(db), ChatStore(db), reason: 'the same database and store: the same history');
    expect(ChatStore(db) == ChatStore(db, storeName: 'other'), isFalse);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat opens on the latest saved chat, in a session of its own: never the '
      'agent\'s default session an earlier chat holds', (tester) async {
    final (store, db) = await storeWith(tester);
    // The core's controller starts in the session 'default'; a chat once saved under it.
    await tester.runAsync(
      () => store.save('default', [
        {'id': 'd-0', 'role': 'user', 'content': 'default topic'},
      ], now: () => 1),
    );
    final c = _SessionController()..session = 'default';
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    expect(c.session, b, reason: 'the latest chat opened');
    expect(find.text('newer topic'), findsNWidgets(2), reason: 'the list and the transcript');
    final list = tester.widget<ChatHistoryList>(find.byType(ChatHistoryList));
    expect(list.activeId, b);
    expect(c.value.messages, hasLength(2));
    c.dispose();
    // Nothing saved yet: a new chat of its own id, not 'default'.
    final empty = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final d = _SessionController()..session = 'default';
    await pump(tester, AgentChat(key: UniqueKey(), controller: d, history: ChatStore(empty!)));
    await settle(tester);
    expect(isChatId(d.session), isTrue, reason: d.session);
    expect(d.value.messages, isEmpty);
    d.dispose();
    await tester.runAsync(db.close);
    await tester.runAsync(empty.close);
  });

  testWidgets('AgentChat saves a run while it goes - after each model call that finishes and '
      'each message added, never per streamed word - and when the app leaves the screen', (
    tester,
  ) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final store = ChatStore(db!);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    Future<String> saved() async =>
        jsonEncode((await tester.runAsync<ChatRecord?>(() => store.get(fresh)))?.messages);
    Json step(String id, String text) => {'id': id, 'description': text};
    final s1 = step('s1', 'Find the laptops');
    // The person's message, sent: written at once.
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'Compare three laptops'},
    ]);
    await settle(tester);
    expect(await saved(), contains('Compare three laptops'), reason: 'the message sent');
    // A step streams: a save writes the whole chat again, so words alone write nothing.
    c.events([
      {'type': 'step.start', 'index': 0, 'total': 2, 'step': s1},
      for (final w in ['Three ', 'models ', 'found.'])
        {'type': 'step.text-delta', 'step': s1, 'delta': w},
    ]);
    await settle(tester);
    await tester.pump(const Duration(seconds: 10));
    await settle(tester);
    expect(await saved(), isNot(contains('models found.')), reason: 'streamed words write nothing');
    // The model's answer of a tool-loop round (a tool asked for): written.
    c.events([
      {
        'type': 'step.tool-call',
        'step': s1,
        'name': 'web_search',
        'input': {'q': 'laptops'},
      },
    ]);
    await settle(tester);
    expect(await saved(), contains('web_search'), reason: 'a round\'s model answer');
    // The tool's result alone: not.
    c.events([
      {'type': 'step.tool-result', 'step': s1, 'name': 'web_search', 'output': 'RESULT-42'},
    ]);
    await settle(tester);
    expect(await saved(), isNot(contains('RESULT-42')), reason: 'a tool result alone');
    // A model call that ends (its usage counted), mid-step: written.
    c.events([
      {
        'type': 'usage',
        'phase': 'execute',
        'usage': {'inputTokens': 120, 'outputTokens': 30, 'totalTokens': 150},
      },
    ]);
    await settle(tester);
    expect(await saved(), contains('RESULT-42'), reason: 'a model call finished');
    // A message sent into the running loop, delivered: written at once.
    c.events([
      {'type': 'message.queued', 'id': 'q1', 'text': 'Under 1000 dollars'},
      {'type': 'message.delivered', 'id': 'q1', 'text': 'Under 1000 dollars', 'at': 'round'},
    ]);
    await settle(tester);
    expect(await saved(), contains('Under 1000 dollars'), reason: 'a steering message');
    // The next words stream: not written until the app goes to the background - then at once.
    c.events([
      {'type': 'step.text-delta', 'step': s1, 'delta': ' Cheapest first.'},
    ]);
    await settle(tester);
    expect(await saved(), isNot(contains('Cheapest first.')));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    // The save is made in the background (a database write): look until it is there, as long as
    // a slow runner needs - not a wait of a fixed time, which was a coin flip on one.
    final until = DateTime.now().add(const Duration(seconds: 10));
    while (!(await saved()).contains('Cheapest first.') && DateTime.now().isBefore(until)) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      // Not a wait alone: on a slow runner the database pauses (a timer) in the middle of the
      // write, and the timers of a widget test go only when it pumps.
      await tester.pump(const Duration(milliseconds: 1));
    }
    expect(await saved(), contains('Cheapest first.'), reason: 'the app left the screen');
    for (final back in [
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(back);
    }
    c.status('ready');
    await settle(tester);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat: a hostile chat id is never read', (tester) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store, chatId: '../../$a'));
    await settle(tester);
    expect(c.calls.where((x) => x.startsWith('load:')), isEmpty);
    expect(find.textContaining('This chat is not on this device'), findsNothing);
    c.dispose();
    await tester.runAsync(db.close);
  });
}
