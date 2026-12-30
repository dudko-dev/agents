// `AgentChat` on a history over the storage ports (`PortChatStore` on the real SQLite backend):
// what `chat_binding_test.dart` holds for the sembast `ChatStore` - the chat the app names, the
// latest chat opened, a run saved while it goes - and what the ports add: a listing that reads no
// messages, a chat saved per message with the base of its last save, another window's turns kept,
// and a save that fails reported, never thrown.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/sqlite_backend.dart';

const a = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
const b = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
const absent = '5ac16217-8e5d-41df-b293-6f708192a3b4';
const fresh = '2d9e3f84-5b2a-4eac-9f60-3c4d5e6f7081';

/// A controller whose session follows `loadChat` (the fake's is fixed).
class _SessionController extends FakeController {
  String session = fresh;

  @override
  Json snapshotOf(Json s) => {...super.snapshotOf(s), 'sessionId': session};

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    super.loadChat(sessionId, messages: messages, totalUsage: totalUsage);
    session = sessionId;
    apply(LoadAction(messages ?? const []));
  }

  /// The open chat now shows [messages].
  void shown(List<Json> messages) => apply(LoadAction(messages));
}

/// A store whose reads of one chat wait while [gate] is open.
class _Gated extends PortChatStore {
  _Gated(super.backend);
  Completer<void>? gate;

  /// A delete waits for this.
  Completer<void>? erasing;

  @override
  Future<void> delete(String id) async {
    await erasing?.future;
    await super.delete(id);
  }

  @override
  Future<ChatRecord?> get(String id) async {
    final record = await super.get(id);
    await gate?.future;
    return record;
  }
}

/// A [_Gated] store that refuses what it is given while [failing], once [trying] is over.
class _Failing extends _Gated {
  _Failing(super.backend);
  bool failing = false;
  Completer<void>? trying;

  @override
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  }) async {
    if (!failing) {
      return super.save(id, messages, totalUsage: totalUsage, source: source, now: now);
    }
    await trying?.future;
    throw StateError('full');
  }
}

void main() {
  late SqliteBackend backend;
  setUp(() => backend = SqliteBackend.open());
  tearDown(() => backend.dispose());

  Future<PortChatStore> storeWith(WidgetTester tester) async {
    final store = PortChatStore(backend);
    await tester.runAsync(() async {
      var at = 1000;
      for (final (id, text) in [(a, 'older topic'), (b, 'newer topic')]) {
        await store.save(id, [
          {'id': 'msg-0', 'role': 'user', 'content': text},
          {'id': 'msg-1', 'role': 'assistant', 'content': 'Noted.'},
        ], now: () => at += 1000);
      }
    });
    return store;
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

  testWidgets('AgentChat opens the chat the app names; the list shows no message count', (
    tester,
  ) async {
    final store = await storeWith(tester);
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
    expect(c.value.messages, hasLength(2), reason: 'the messages were read for the chat opened');
    expect(find.textContaining('messages'), findsNothing, reason: 'a listing reads no messages');
    expect(changes, isEmpty);
    await pump(tester, chat(b));
    await settle(tester);
    expect(c.session, b);
    await tester.tap(find.text('older topic'));
    await settle(tester);
    expect(c.session, a, reason: 'a row picked is read, then open');
    expect(c.value.messages, hasLength(2), reason: 'with its messages: the list had none');
    expect(changes.last, (a, ChatChangeCause.pick));
    await tester.tap(find.text('New chat'));
    await settle(tester);
    expect(changes.last, (null, ChatChangeCause.newChat));
    expect(tester.takeException(), isNull);
    c.dispose();
  });

  testWidgets('AgentChat: a chat not on this device is said in words; nothing is created', (
    tester,
  ) async {
    final store = await storeWith(tester);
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
    c.dispose();
  });

  testWidgets('AgentChat: a host that hands a NEW PortChatStore of the same backend each build '
      "keeps the person's pick", (tester) async {
    await storeWith(tester);
    final c = _SessionController();
    // The app's way: `history: PortChatStore(backend)` written in its build.
    Widget chat() => AgentChat(controller: c, history: PortChatStore(backend), chatId: a);
    await pump(tester, chat());
    await settle(tester);
    expect(c.session, a);
    await tester.tap(find.text('newer topic'));
    await settle(tester);
    expect(c.session, b);
    for (var i = 0; i < 3; i++) {
      await pump(tester, chat());
      await settle(tester);
    }
    expect(c.session, b, reason: 'a rebuild of the host never opens another chat');
    expect(c.calls.where((x) => x.startsWith('load:')).toList(), ['load:$a', 'load:$b']);
    c.dispose();
  });

  testWidgets('AgentChat opens on the latest saved chat, in a session of its own', (tester) async {
    final store = await storeWith(tester);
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
    expect(tester.widget<ChatHistoryList>(find.byType(ChatHistoryList)).activeId, b);
    expect(c.value.messages, hasLength(2));
    c.dispose();
  });

  testWidgets('AgentChat: a message sent while a picked chat is read: the chat shown stays', (
    tester,
  ) async {
    await storeWith(tester);
    final store = _Gated(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    expect(c.session, b);
    final gate = store.gate = Completer<void>();
    await tester.tap(find.text('older topic'));
    await settle(tester);
    c.status('running');
    await tester.pump();
    gate.complete();
    await settle(tester);
    expect(c.session, b, reason: 'opening the other chat would stop the run');
    expect(c.calls, isNot(contains('load:$a')));
    c.dispose();
  });

  testWidgets('AgentChat: of chats read slowly the last one asked for is shown', (tester) async {
    await storeWith(tester);
    final store = _Gated(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    expect(c.session, b);
    // Picked, and then a new conversation was begun; picked, and more was said in the open one.
    for (final then in <Future<void> Function()>[
      () => tester.tap(find.text('New chat').first),
      () async => c.shown([
        {'id': 'n', 'role': 'user', 'content': 'more'},
      ]),
    ]) {
      final gate = store.gate = Completer<void>();
      await tester.tap(find.text('older topic'));
      await settle(tester);
      await then();
      await settle(tester);
      final shown = c.session;
      gate.complete();
      await settle(tester);
      expect(c.session, shown);
      expect(c.calls, isNot(contains('load:$a')));
    }
    // One picked, then the other: the first one's answer does not take the second one's place.
    final first = store.gate = Completer<void>();
    await tester.tap(find.text('older topic'));
    await settle(tester);
    final second = store.gate = Completer<void>();
    await tester.tap(find.text('newer topic').first);
    await settle(tester);
    first.complete();
    await settle(tester);
    expect(c.calls, isNot(contains('load:$a')));
    second.complete();
    await settle(tester);
    expect(c.session, b);
    c.dispose();
  });

  testWidgets('AgentChat: a chat deleted while it is read is not shown', (tester) async {
    await storeWith(tester);
    final store = _Gated(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    final reading = store.gate = Completer<void>();
    await tester.tap(find.text('older topic'));
    await settle(tester);
    await tester.tap(find.byTooltip('Delete the chat: older topic'));
    await settle(tester);
    reading.complete();
    await settle(tester);
    expect(c.session, b);
    expect(c.calls, isNot(contains('load:$a')));
    c.dispose();
  });

  testWidgets('AgentChat: the open chat deleted slowly does not take the person off another one', (
    tester,
  ) async {
    await storeWith(tester);
    final store = _Gated(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    expect(c.session, b);
    final deleting = store.erasing = Completer<void>();
    await tester.tap(find.byTooltip('Delete the chat: newer topic'));
    await settle(tester);
    await tester.tap(find.text('older topic'));
    await settle(tester);
    expect(c.session, a);
    deleting.complete();
    await settle(tester);
    expect(c.session, a);
    c.dispose();
  });

  testWidgets('AgentChat: a chat that could not be saved and is tried again does not take the '
      'place of one picked after it', (tester) async {
    await storeWith(tester);
    final store = _Failing(backend);
    // (Each refused save is reported.)
    final reported = <FlutterErrorDetails>[];
    final report = FlutterError.onError;
    FlutterError.onError = reported.add;
    addTearDown(() => FlutterError.onError = report);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    // Not saved: held, and listed.
    await tester.tap(find.text('New chat').first);
    await settle(tester);
    final held = c.session;
    store.failing = true;
    c.events([
      {'type': 'run.start', 'goal': 'held topic'},
      {'type': 'final', 'text': 'Done'},
    ]);
    c.status('idle');
    await settle(tester);
    await tester.tap(find.text('newer topic').first);
    await settle(tester);
    expect(c.session, b);
    // Picked: its save is tried again, and meanwhile another one is picked.
    final trying = store.trying = Completer<void>();
    final reading = store.gate = Completer<void>();
    await tester.tap(find.byKey(ValueKey('history-$held')));
    await settle(tester);
    await tester.tap(find.text('older topic'));
    await settle(tester);
    trying.complete();
    await settle(tester);
    expect(c.session, b);
    reading.complete();
    await settle(tester);
    expect(c.session, a);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    FlutterError.onError = report;
    expect(reported.map((e) => '${e.exception}').toSet(), {'Bad state: full'});
    c.dispose();
  });

  testWidgets('AgentChat: nothing saved, or a latest chat with no message, is a new chat of its '
      'own id', (tester) async {
    final d = _SessionController()..session = 'default';
    await pump(tester, AgentChat(controller: d, history: PortChatStore(backend)));
    await settle(tester);
    expect(isChatId(d.session), isTrue, reason: d.session);
    expect(d.value.messages, isEmpty);
    d.dispose();
    // A header with no message (a chat made by `chats.put` alone).
    await tester.runAsync(
      () => backend.call('chats.put', {'id': a, 'title': 'Empty', 'createdAt': 5, 'contentAt': 5}),
    );
    final e = _SessionController()..session = 'default';
    await pump(tester, AgentChat(key: UniqueKey(), controller: e, history: PortChatStore(backend)));
    await settle(tester);
    expect(isChatId(e.session), isTrue);
    expect(e.session, isNot(a), reason: 'a chat with nothing in it is not opened');
    e.dispose();
  });

  testWidgets('AgentChat: a hostile chat id is never read', (tester) async {
    final store = await storeWith(tester);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store, chatId: '../../$a'));
    await settle(tester);
    expect(c.calls.where((x) => x.startsWith('load:')), isEmpty);
    expect(backend.argsOf('chats.get').where((x) => '${x['id']}'.contains('..')), isEmpty);
    c.dispose();
  });

  testWidgets('AgentChat deletes a chat from the list', (tester) async {
    final store = await storeWith(tester);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store, chatId: a));
    await settle(tester);
    await tester.tap(find.byTooltip('Delete the chat: newer topic'));
    await settle(tester);
    expect((await tester.runAsync(store.list))!.map((r) => r.id), [a]);
    expect(await tester.runAsync(() => store.get(b)), isNull);
    c.dispose();
  });

  testWidgets('AgentChat saves a run while it goes - after each model call that finishes and '
      'each message added, never per streamed word - and when the app leaves the screen, a '
      'message at a time', (tester) async {
    final store = PortChatStore(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    Future<String> saved() async =>
        jsonEncode((await tester.runAsync<ChatRecord?>(() => store.get(fresh)))?.messages);
    int saves() => backend.argsOf('messages.saveChat').length;
    Future<Map<String, Object?>> seqs() async => {
      for (final r in (await tester.runAsync(() => backend.messageRows(fresh)))!)
        r['msgId'] as String: r['changeSeq'],
    };
    Json step(String id, String text) => {'id': id, 'description': text};
    final s1 = step('s1', 'Find the laptops');
    // The person's message, sent: written at once.
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'Compare three laptops'},
    ]);
    await settle(tester);
    expect(await saved(), contains('Compare three laptops'), reason: 'the message sent');
    final first = await seqs();
    // A step streams: words alone write nothing - not even a call.
    final before = saves();
    c.events([
      {'type': 'step.start', 'index': 0, 'total': 2, 'step': s1},
      for (final w in ['Three ', 'models ', 'found.'])
        {'type': 'step.text-delta', 'step': s1, 'delta': w},
    ]);
    await settle(tester);
    await tester.pump(const Duration(seconds: 10));
    await settle(tester);
    expect(await saved(), isNot(contains('models found.')), reason: 'streamed words write nothing');
    expect(saves(), before, reason: 'no save is even asked for');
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
    expect(await saved(), contains('web_search'), reason: "a round's model answer");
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
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    expect(await saved(), contains('Cheapest first.'), reason: 'the app left the screen');
    for (final back in [
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(back);
    }
    // The person's own message was written once: every save after it left its row alone.
    expect(
      (await seqs())[first.keys.first],
      first.values.first,
      reason: 'a message is written when it changes',
    );
    // Every save carried the base of the one before: none of them merged.
    final bases = backend.argsOf('messages.saveChat').map((x) => (x['base'] as Map)['changeSeq']);
    expect(bases.first, 0);
    expect(bases.skip(1), everyElement(greaterThan(0)));
    c.status('ready');
    await settle(tester);
    c.dispose();
  });

  testWidgets("AgentChat keeps another window's turns: a save that merged shows the chat as it is "
      'saved now', (tester) async {
    final store = PortChatStore(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'My first question'},
    ]);
    c.status('ready');
    await settle(tester);
    // Another window of the app, on the same database, runs a turn of its own in this chat.
    final other = SqliteBackend.open(dir: backend.dir);
    addTearDown(other.close);
    final window = PortChatStore(other);
    await tester.runAsync(() async {
      final seen = (await window.get(fresh))!;
      await window.save(fresh, [
        ...seen.messages,
        {'id': 'msg-5', 'role': 'user', 'content': 'From the other window', 'startedAt': 9},
      ]);
    });
    // This window's person asks something else and the run ends.
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'My second question'},
    ]);
    c.status('ready');
    await settle(tester);
    final contents = [for (final m in c.value.messages) m.json['content']];
    expect(contents, contains('From the other window'), reason: 'shown, not lost');
    expect(contents, containsAll(['My first question', 'My second question']));
    final stored = (await tester.runAsync(() => store.get(fresh)))!;
    expect([for (final m in stored.messages) m['content']], contents);
    expect(tester.takeException(), isNull);
    c.dispose();
  });

  testWidgets(
    'AgentChat: a save that merged while a run goes does not replace what the run shows, the '
    "run's later saves do not undo it, and the chat is shown as saved when the run is over",
    (tester) async {
      final store = PortChatStore(backend);
      final c = _SessionController();
      await pump(tester, AgentChat(controller: c, history: store));
      await settle(tester);
      c.status('running');
      c.events([
        {'type': 'run.start', 'goal': 'My first question'},
      ]);
      await settle(tester);
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final window = PortChatStore(other);
      await tester.runAsync(() async {
        final seen = (await window.get(fresh))!;
        await window.save(fresh, [
          ...seen.messages,
          {'id': 'msg-9', 'role': 'user', 'content': 'From the other window', 'startedAt': 9},
        ]);
      });
      // Read through the other window's store: a `get` on this window's own store is "the view
      // takes this chat", which is what a merge in progress waits for - it must not be called here.
      Future<List<Object?>> stored() async => [
        for (final m in (await tester.runAsync(() => window.get(fresh)))!.messages) m['content'],
      ];
      final loads = c.calls.where((x) => x.startsWith('load:')).length;
      void modelCall() => c.events([
        {
          'type': 'usage',
          'phase': 'execute',
          'usage': {'inputTokens': 1, 'outputTokens': 1, 'totalTokens': 2},
        },
      ]);
      // A model call finishes: saved, and the save merges - the run's own view stays as it is.
      modelCall();
      await settle(tester);
      expect(
        c.calls.where((x) => x.startsWith('load:')).length,
        loads,
        reason: 'no reload mid-run',
      );
      expect(c.value.isRunning, isTrue);
      final shown = [for (final m in c.value.messages) m.json['content']];
      expect(shown, isNot(contains('From the other window')));
      expect(await stored(), contains('From the other window'));
      // The next model call is saved too, and its save does not undo the merge.
      modelCall();
      await settle(tester);
      expect(await stored(), contains('From the other window'), reason: 'not deleted by the run');
      expect(backend.argsOf('messages.saveChat').length, greaterThan(2));
      // The run ends: the chat is read and shown, so the view and the store are one chat again.
      c.status('ready');
      await settle(tester);
      expect(
        [for (final m in c.value.messages) m.json['content']],
        contains('From the other window'),
        reason: 'what the other window saved is shown when the run is over',
      );
      final end = await stored();
      expect(end.where((x) => x == 'My first question'), hasLength(1));
      expect(end.where((x) => x == 'From the other window'), hasLength(1));
      // And what is shown is what is stored: a save of it adds, deletes and renumbers nothing (the
      // answer the run left `pending` is written as finished - the one change the view makes).
      Future<List<Object?>> identities() async => [
        for (final r in (await tester.runAsync(() => backend.messageRows(fresh)))!)
          '${r['msgId']}: ${((r['json'] is String ? jsonDecode(r['json'] as String) : r['json']) as Map)['content']}',
      ];
      final rows = await identities();
      await tester.runAsync(() => store.save(fresh, [for (final m in c.value.messages) m.json]));
      expect(await identities(), rows);
      c.dispose();
    },
  );

  testWidgets('AgentChat: a save that fails is reported, never thrown, and the next one is tried', (
    tester,
  ) async {
    final store = PortChatStore(backend);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store));
    await settle(tester);
    var failing = true;
    backend.interceptor = (op, args) => op == 'messages.saveChat' && failing
        ? Future<Object?>.error(StorageError('invalid_argument', 'the disk is full'))
        : null;
    final reported = <FlutterErrorDetails>[];
    final before = FlutterError.onError;
    FlutterError.onError = reported.add;
    addTearDown(() => FlutterError.onError = before);
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'First question'},
    ]);
    c.status('ready');
    await settle(tester);
    expect(reported, hasLength(1), reason: 'said once, to the framework');
    expect(reported.single.exception, isA<StorageError>());
    expect(reported.single.library, 'dudko_agent_flutter');
    expect('${reported.single.context}', contains('saving the chat'));
    expect(await tester.runAsync(store.list), isEmpty);
    failing = false;
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'Second question'},
    ]);
    c.status('ready');
    await settle(tester);
    final read = await tester.runAsync(() => store.get(fresh));
    expect([for (final m in read!.messages) m['content']], contains('Second question'));
    c.dispose();
  });
}
