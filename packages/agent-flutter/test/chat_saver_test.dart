// `ChatSaver` on the history over the storage ports (`PortChatStore` on the real SQLite backend):
// the one writer of chats, for the chat on screen and any other. `AgentChat` saving through it is
// held here and by `chat_binding_test.dart` and `chat_ports_test.dart`.

import 'dart:async';
import 'dart:convert';
import 'dart:developer';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/store/chat_saver.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/sqlite_backend.dart';

const a = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
const b = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
const d = '2d9e3f84-5b2a-4eac-9f60-3c4d5e6f7a81';

// The store's reads run on the test's clock and on the real one: both are let go.
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Json user(String id, String text) => {'id': id, 'role': 'user', 'content': text};
Json answer(String id, String text) => {'id': id, 'role': 'assistant', 'content': text};

/// A chat as a view shows it.
AgentSnapshot view(String id, List<Json> messages, {bool running = false}) => AgentSnapshot({
  ...createInitialAgentState(),
  'sessionId': id,
  'messages': messages,
  'isRunning': running,
});

/// Wait until the collector has been round: what nothing holds is gone.
Future<void> collect() async {
  final from = reachabilityBarrier;
  final garbage = <List<int>>[];
  while (reachabilityBarrier < from + 3) {
    garbage.add(List<int>.filled(100000, 0));
    if (garbage.length > 10) garbage.removeAt(0);
    await Future<void>.delayed(Duration.zero);
  }
}

/// A screen, the saver of it, and what it was told.
class _Screen {
  _Screen(ChatHistory history, {Duration? drafts, String? Function()? source}) {
    saver = ChatSaver(
      screen: () => shown,
      history: history,
      drafts: drafts,
      source: source,
      failed: (e, _) => errors.add(e),
      merged: (saved, _) => merges.add(saved),
    );
  }

  late final ChatSaver saver;
  AgentSnapshot shown = view(a, const []);
  final errors = <Object>[];
  final merges = <ChatRecord>[];

  void show(AgentSnapshot next) {
    shown = next;
    saver.update();
  }
}

/// A history that is not the ports': its writes wait or fail when told, and do not queue.
class _Own implements ChatHistory {
  final records = <String, ChatRecord>{};
  Completer<void>? gate;

  /// The next saves, one each, before [gate]: a save waits for its own (completed with an error,
  /// it fails).
  final next = <Completer<void>>[];

  /// Holds a delete after the record is gone.
  Completer<void>? deleteGate;
  bool failing = false;

  /// Holds a list.
  Completer<void>? listGate;

  /// Holds a read of one chat.
  Completer<void>? getGate;

  /// A record that is there is merged onto, as a store does with a chat another window wrote.
  bool merging = false;
  final calls = <String>[];
  int get saves => calls.where((c) => c.startsWith('save:')).length;

  @override
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  }) async {
    calls.add('save:$id');
    final held = next.isNotEmpty ? next.removeAt(0) : gate;
    if (held != null) await held.future;
    if (failing) throw StateError('the disk is full');
    final there = merging ? records[id] : null;
    return records[id] = ChatRecord(
      id: id,
      title: chatTitle(messages),
      createdAt: 1,
      updatedAt: 2,
      messages: [...?there?.messages, ...messages],
      merged: there != null,
    );
  }

  @override
  Future<void> delete(String id) async {
    calls.add('delete:$id');
    records.remove(id);
    await deleteGate?.future;
  }

  @override
  Future<List<ChatRecord>> list() async {
    await listGate?.future;
    return [...records.values];
  }

  @override
  Stream<List<ChatRecord>> watch() => Stream.value([...records.values]);

  @override
  Future<ChatRecord?> get(String id) async {
    await getGate?.future;
    return records[id];
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// A controller whose session follows `loadChat` (the fake's is fixed).
class _SessionController extends FakeController {
  String session = a;

  @override
  Json snapshotOf(Json s) => {...super.snapshotOf(s), 'sessionId': session};

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    super.loadChat(sessionId, messages: messages, totalUsage: totalUsage);
    session = sessionId;
    apply(LoadAction(messages ?? const []));
  }
}

/// Its listing reads no messages, as the ports' does not.
class _Headers extends _Own {
  @override
  Future<List<ChatRecord>> list() async => [
    for (final r in records.values)
      ChatRecord.header(id: r.id, title: r.title, createdAt: r.createdAt, updatedAt: r.updatedAt),
  ];

  @override
  Stream<List<ChatRecord>> watch() => Stream.fromFuture(list());
}

void main() {
  late SqliteBackend backend;
  late PortChatStore store;
  setUp(() {
    backend = SqliteBackend.open();
    store = PortChatStore(backend);
  });
  tearDown(() => backend.dispose());

  Future<List<Object?>> contents(String id, [PortChatStore? through]) async => [
    for (final m in (await (through ?? store).get(id))?.messages ?? const <Json>[]) m['content'],
  ];

  /// Another window of the app on the same database.
  PortChatStore window() {
    final other = SqliteBackend.open(dir: backend.dir);
    addTearDown(other.close);
    return PortChatStore(other);
  }

  void failSaves(bool Function() failing) =>
      backend.interceptor = (op, args) => op == 'messages.saveChat' && failing()
      ? Future<Object?>.error(StorageError('invalid_argument', 'the disk is full'))
      : null;

  /// `AgentChat` with a run under way, some of its answer not written yet.
  Future<_SessionController> midRun(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = _SessionController();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: store),
        ),
      ),
    );
    await settle(tester);
    // (A new chat of its own id is started where nothing is saved.)
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'A question'},
    ]);
    await settle(tester);
    c.events([
      {
        'type': 'step.start',
        'index': 0,
        'total': 1,
        'step': {'id': 's1', 'description': 'Look'},
      },
      {
        'type': 'step.text-delta',
        'step': {'id': 's1', 'description': 'Look'},
        'delta': 'Half an answer',
      },
    ]);
    await settle(tester);
    return c;
  }

  Future<String> stored(WidgetTester tester, String id) async =>
      jsonEncode((await tester.runAsync(() => store.get(id)))?.messages);

  int loads(FakeController c) => c.calls.where((x) => x.startsWith('load:')).length;

  for (final headers in [true, false]) {
    testWidgets('AgentChat: a chat left with its last save under way opens as it was left '
        '(headers: $headers)', (tester) async {
      tester.view.physicalSize = const Size(1280, 800) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final c = _SessionController();
      final own = headers ? _Headers() : _Own();
      for (final id in [a, b]) {
        own.records[id] = ChatRecord(
          id: id,
          title: 'Chat ${id == a ? 'one' : 'two'}',
          createdAt: 1,
          updatedAt: 1,
          messages: [user('u$id', 'Earlier')],
        );
      }
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: AgentChat(controller: c, history: own),
          ),
        ),
      );
      await settle(tester);
      expect(c.session, a);
      c.status('running');
      c.events([
        {'type': 'run.start', 'goal': 'A question'},
      ]);
      await settle(tester);
      // The run's end is slow to be saved.
      final gate = own.gate = Completer<void>();
      c.events([
        {'type': 'final', 'text': 'The whole answer'},
      ]);
      c.status('idle');
      await settle(tester);
      await tester.tap(find.byKey(const ValueKey('history-$b')));
      await settle(tester);
      expect(c.session, b);
      await tester.tap(find.byKey(const ValueKey('history-$a')));
      await settle(tester);
      gate.complete();
      await settle(tester);
      expect(c.session, a);
      expect(c.value.messages.last.content, 'The whole answer');
      await tester.pumpWidget(const SizedBox());
      await settle(tester);
      c.dispose();
    });
  }

  testWidgets('AgentChat: a chat named again with its last save under way opens as it was left', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = _SessionController();
    final own = _Own();
    for (final id in [a, b]) {
      own.records[id] = ChatRecord(
        id: id,
        title: id,
        createdAt: 1,
        updatedAt: 1,
        messages: [user('u$id', 'Earlier')],
      );
    }
    Widget app({String? chatId}) => MaterialApp(
      home: Scaffold(
        body: AgentChat(controller: c, history: own, chatId: chatId),
      ),
    );
    await tester.pumpWidget(app());
    await settle(tester);
    expect(c.session, a);
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'A question'},
    ]);
    await settle(tester);
    final gate = own.gate = Completer<void>();
    c.events([
      {'type': 'final', 'text': 'The whole answer'},
    ]);
    c.status('idle');
    await settle(tester);
    await tester.pumpWidget(app(chatId: b));
    await settle(tester);
    expect(c.session, b);
    await tester.pumpWidget(app(chatId: a));
    await settle(tester);
    gate.complete();
    await settle(tester);
    expect(c.session, a);
    expect(c.value.messages.last.content, 'The whole answer');
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
  });

  testWidgets('AgentChat: a named chat read late does not replace what was said meanwhile', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = _SessionController();
    final own = _Own();
    Widget app({String? chatId}) => MaterialApp(
      home: Scaffold(
        body: AgentChat(controller: c, history: own, chatId: chatId),
      ),
    );
    await tester.pumpWidget(app());
    await settle(tester);
    final id = c.session;
    own.records[id] = ChatRecord(
      id: id,
      title: 'Older',
      createdAt: 1,
      updatedAt: 1,
      messages: [user('u', 'Older')],
    );
    final reading = own.getGate = Completer<void>();
    await tester.pumpWidget(app(chatId: id));
    await settle(tester);
    // The person says something before the read is over.
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'Said meanwhile'},
    ]);
    await settle(tester);
    final before = loads(c);
    reading.complete();
    await settle(tester);
    expect(loads(c), before);
    expect(c.value.messages.first.content, 'Said meanwhile');
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
  });

  for (final ended in [false, true]) {
    testWidgets('AgentChat: the chat on screen named again stays as it is (run over: $ended)', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1280, 800) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final c = _SessionController();
      // A history whose list has not got the chat yet, and whose record of it is older.
      final own = _Own();
      Widget app({String? chatId}) => MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: own, chatId: chatId),
        ),
      );
      await tester.pumpWidget(app());
      await settle(tester);
      final gate = own.gate = Completer<void>();
      c.status('running');
      c.events([
        {'type': 'run.start', 'goal': 'A question'},
      ]);
      await settle(tester);
      c.events([
        {'type': 'final', 'text': 'The whole answer'},
      ]);
      if (ended) c.status('idle');
      await tester.pump();
      final id = c.session;
      own.records[id] = ChatRecord(
        id: id,
        title: 'A question',
        createdAt: 1,
        updatedAt: 1,
        messages: [user('u', 'A question')],
      );
      final before = loads(c);
      await tester.pumpWidget(app(chatId: id));
      await settle(tester);
      expect(loads(c), before);
      expect(c.value.messages.last.content, 'The whole answer');
      gate.complete();
      await settle(tester);
      expect(loads(c), before);
      expect(c.value.messages.last.content, 'The whole answer');
      await tester.pumpWidget(const SizedBox());
      await settle(tester);
      c.dispose();
    });
  }

  testWidgets('AgentChat writes what is unwritten of a run when the chat is closed', (
    tester,
  ) async {
    final c = await midRun(tester);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    expect(await stored(tester, c.session), contains('Half an answer'));
    c.dispose();
  });

  testWidgets('AgentChat writes what is unwritten of a run before it opens another chat', (
    tester,
  ) async {
    final c = await midRun(tester);
    final left = c.session;
    await tester.runAsync(() => store.save(b, [user('b1', 'Another')]));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: store, chatId: b),
        ),
      ),
    );
    await settle(tester);
    expect(c.session, b);
    expect(await stored(tester, left), contains('Half an answer'));
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
  });

  testWidgets('AgentChat writes what is unwritten of a run when it is given another controller', (
    tester,
  ) async {
    final c = await midRun(tester);
    final next = _SessionController()..session = d;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: next, history: store),
        ),
      ),
    );
    await settle(tester);
    expect(await stored(tester, c.session), contains('Half an answer'));
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
    next.dispose();
  });

  testWidgets('AgentChat: a deleted chat that was never saved is not saved after', (tester) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    var failing = true;
    failSaves(() => failing);
    final c = _SessionController();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: c, history: store),
        ),
      ),
    );
    await settle(tester);
    c.events([
      {'type': 'run.start', 'goal': 'Kept only here'},
    ]);
    await settle(tester);
    expect(tester.takeException(), isNotNull);
    final id = c.session;
    await tester.tap(find.byKey(const ValueKey('history-new')));
    await settle(tester);
    // (Leaving it tried once more.)
    tester.takeException();
    await tester.tap(find.byTooltip('Delete the chat: Kept only here'));
    await settle(tester);
    expect(find.byKey(ValueKey('history-$id')), findsNothing);
    // Its retry, which would now land, is gone with it.
    failing = false;
    await tester.pump(const Duration(seconds: 6));
    await settle(tester);
    expect(await tester.runAsync(() => store.get(id)), isNull);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
  });

  testWidgets('a chat screen built again does not rewrite the chat it is left from', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = _SessionController();
    Widget app() => MaterialApp(
      home: Scaffold(
        body: AgentChat(controller: c, history: store),
      ),
    );
    await tester.pumpWidget(app());
    await settle(tester);
    c.events([
      {'type': 'run.start', 'goal': 'A question'},
      {'type': 'final', 'text': 'Done'},
    ]);
    c.status('idle');
    await settle(tester);
    final first = c.session;
    final before = (await tester.runAsync(() => store.get(first)))!;
    // The screen is left and built again around the same controller.
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(app());
    await settle(tester);
    await tester.tap(find.text('New chat').first);
    await settle(tester);
    expect(c.session, isNot(first));
    expect((await tester.runAsync(() => store.get(first)))!.updatedAt, before.updatedAt);
    c.dispose();
  });

  test('what the screen has ahead of the history', () async {
    final own = _Own();
    final s = _Screen(own);
    final said = [user('a1', 'said')];
    final gate = own.gate = Completer<void>();
    s.show(view(a, said));
    // The first write is under way.
    expect(s.saver.writing(a), isTrue);
    expect(s.saver.aheadOnScreen(a), isTrue);
    expect(s.saver.writing(b), isFalse);
    gate.complete();
    await pumpEventQueue();
    // Written, and nothing goes on: the history has it.
    expect(s.saver.writing(a), isFalse);
    expect(s.saver.aheadOnScreen(a), isFalse);
    // A run goes on over what is written.
    s.shown = view(a, said, running: true);
    expect(s.saver.aheadOnScreen(a), isTrue);
    expect(s.saver.aheadOnScreen(b), isFalse);
    // Something no write has taken.
    s.shown = view(a, [...said, answer('a2', 'unwritten')]);
    expect(s.saver.aheadOnScreen(a), isTrue);
    s.shown = view(a, const [], running: true);
    expect(s.saver.aheadOnScreen(a), isFalse);
    // Deleted while still on screen: it is ahead of nothing.
    s.shown = view(a, said);
    await s.saver.forget(a);
    expect(s.saver.aheadOnScreen(a), isFalse);
    // Said something since: it is a chat again.
    s.shown = view(a, [...said, user('a3', 'and again')]);
    expect(s.saver.aheadOnScreen(a), isTrue);
    s.saver.stop();
  });

  test('a transcript is left unwritten only for the history that has it', () async {
    final own = _Own();
    final other = _Own();
    final left = view(a, [user('a1', 'kept')]);
    final s = _Screen(own)..show(left);
    await pumpEventQueue();
    await (_Screen(own)..shown = left).saver.leave();
    expect(own.calls, ['save:$a']);
    await (_Screen(other)..shown = left).saver.leave();
    expect(other.calls, ['save:$a']);
    s.saver.stop();
  });

  test('a chat opened from what could not be saved is not taken for saved', () async {
    final own = _Own()..failing = true;
    final s = _Screen(own)..show(view(a, [user('a1', 'held')]));
    await pumpEventQueue();
    s.saver.stop();
    final opened = view(a, s.saver.held(a)!.messages);
    s.shown = opened;
    s.saver.read();
    own.failing = false;
    await (_Screen(own)..shown = opened).saver.leave();
    expect(own.records[a]?.messages.single['content'], 'held');
  });

  test('a chat not on screen is saved, into its own row', () async {
    final s = _Screen(store)..show(view(a, [user('a1', 'shown')]));
    s.saver.update(view(b, [user('b1', 'hidden'), answer('b2', 'Noted.')]));
    await s.saver.saveNow();
    expect(await contents(a), ['shown']);
    expect(await contents(b), ['hidden', 'Noted.']);
    expect(s.errors, isEmpty);
  });

  test('two chats whose runs go at once never cross', () async {
    final s = _Screen(store);
    final one = [user('a1', 'one')];
    final two = [user('b1', 'two')];
    s.show(view(a, one, running: true));
    s.saver.update(view(b, two, running: true));
    // Their answers arrive in turn, and the screen changes hands twice in between.
    s.shown = view(b, [...two, answer('b2', 'for two')], running: true);
    s.saver.update();
    s.saver.update(view(a, [...one, answer('a2', 'for one')], running: true));
    s.shown = view(a, [...one, answer('a2', 'for one'), user('a3', 'more one')], running: true);
    s.saver.update();
    s.saver.update(view(b, [...two, answer('b2', 'for two'), user('b3', 'more two')]));
    await s.saver.saveNow();
    expect(await contents(a), ['one', 'for one', 'more one']);
    expect(await contents(b), ['two', 'for two', 'more two']);
  });

  test('a new chat that is left has its row before the screen moves', () async {
    final s = _Screen(store)..show(view(a, [user('a1', 'first')], running: true));
    // Words alone: unwritten until the chat is left.
    s.shown = view(a, [user('a1', 'first'), answer('a2', 'So far')], running: true);
    final left = s.saver.leave();
    s.show(view(b, const []));
    await left;
    expect(await contents(a), ['first', 'So far']);
    expect(await store.get(b), isNull);
  });

  test('a chat that left the screen keeps where it ran', () async {
    String? source = 'one';
    final s = _Screen(store, source: () => source)
      ..show(view(a, [user('a1', 'first')], running: true));
    await pumpEventQueue();
    // The screen is another agent's now.
    source = 'two';
    final left = view(a, [user('a1', 'first'), answer('a2', 'the rest')], running: true);
    s.shown = view(b, const []);
    await s.saver.leave(left);
    s.show(view(b, [user('b1', 'other')]));
    await pumpEventQueue();
    expect((await store.get(a))!.messages, hasLength(2));
    expect((await store.get(a))!.source, 'one');
    expect((await store.get(b))!.source, 'two');
  });

  test('a chat opened from what could not be saved is still saved by a retry', () async {
    var failing = true;
    failSaves(() => failing);
    final s = _Screen(store)..show(view(a, [user('a1', 'first')]));
    await pumpEventQueue();
    s.show(view(b, const []));
    // Opened again, as the saver holds it, and gone on with.
    final held = s.saver.held(a)!.messages;
    s.shown = view(a, held);
    s.saver.read();
    s.show(view(a, [...held, user('a2', 'second')]));
    await pumpEventQueue();
    failing = false;
    expect(await s.saver.retryAll(), isTrue);
    expect(await contents(a), ['first', 'second']);
    s.saver.stop();
  });

  test('a save that failed is tried again after the chat was left', () async {
    var failing = true;
    failSaves(() => failing);
    final s = _Screen(store)..show(view(a, [user('a1', 'kept')]));
    await pumpEventQueue();
    expect(s.errors, hasLength(1));
    expect(s.saver.unsaved, [a]);
    expect(s.saver.held(a)!.messages.single['content'], 'kept');
    expect(await store.get(a), isNull);
    failing = false;
    // Another chat saves: the one held back is tried at once.
    s.show(view(b, [user('b1', 'next')]));
    await pumpEventQueue();
    expect(s.saver.unsaved, isEmpty);
    expect(await contents(a), ['kept']);
    expect(await contents(b), ['next']);
  });

  testWidgets("a hidden chat's failed save is tried again by itself, once", (tester) async {
    final own = _Own()..failing = true;
    final s = _Screen(own);
    s.saver.update(view(b, [user('b1', 'hidden')]));
    await tester.pump();
    expect(own.calls, ['save:$b']);
    await tester.pump(const Duration(seconds: 5));
    expect(own.calls, ['save:$b', 'save:$b'], reason: 'once by itself');
    await tester.pump(const Duration(minutes: 5));
    expect(own.calls, hasLength(2), reason: 'never again by itself');
    own.failing = false;
    unawaited(s.saver.retryAll());
    await tester.pump();
    expect(own.records[b]!.messages.single['content'], 'hidden');
    expect(s.saver.unsaved, isEmpty);
    s.saver.stop();
  });

  test('a delete with a write in flight leaves no record', () async {
    final s = _Screen(store)..show(view(a, [user('a1', 'gone')]));
    // Asked and not landed yet.
    s.saver.update(view(b, [user('b1', 'hidden, gone too')]));
    final deletes = Future.wait([s.saver.forget(a), s.saver.forget(b)]);
    // Their runs still hand changes over while the deletes are under way.
    s.show(view(a, [user('a1', 'gone'), answer('a2', 'still streaming')]));
    s.saver.update(view(b, [user('b1', 'hidden, gone too'), answer('b2', 'so is this')]));
    await deletes;
    await pumpEventQueue();
    expect(await store.get(a), isNull);
    expect(await store.get(b), isNull);
    expect(s.errors, isEmpty);
  });

  test('no write starts while a chat is deleted; a delete that fails leaves it saved', () async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, [user('a1', 'kept')]));
    await pumpEventQueue();
    final gate = own.deleteGate = Completer<void>();
    final done = expectLater(s.saver.forget(a), throwsStateError);
    await pumpEventQueue();
    s.show(view(a, [user('a1', 'kept'), answer('a2', 'more')]));
    expect(own.calls, ['save:$a', 'delete:$a']);
    gate.completeError(StateError('the store is busy'));
    await done;
    await pumpEventQueue();
    expect(own.records[a]!.messages, hasLength(2));
  });

  testWidgets('a write that lands long after its chat was deleted is deleted again', (
    tester,
  ) async {
    final gate = Completer<void>();
    final own = _Own()..gate = gate;
    final s = _Screen(own)..show(view(a, [user('a1', 'slow')]));
    var deleted = false;
    unawaited(s.saver.forget(a).then((_) => deleted = true));
    await tester.pump(const Duration(seconds: 3));
    expect(deleted, isFalse, reason: 'a write under way is waited for');
    await tester.pump(const Duration(seconds: 2));
    expect(deleted, isTrue, reason: 'but not for ever');
    gate.complete();
    await tester.pump();
    expect(own.records, isEmpty);
    expect(own.calls, ['save:$a', 'delete:$a', 'delete:$a']);
    s.saver.stop();
  });

  testWidgets('a write that lands while its chat is being deleted is deleted again', (
    tester,
  ) async {
    final save = Completer<void>(), delete = Completer<void>();
    final own = _Own()
      ..gate = save
      ..deleteGate = delete;
    final s = _Screen(own)..show(view(a, [user('a1', 'slow')]));
    unawaited(s.saver.forget(a));
    // The write is not waited for any longer; it lands after the record was removed.
    await tester.pump(const Duration(seconds: 5));
    save.complete();
    await tester.pump();
    expect(own.records, isNotEmpty);
    delete.complete();
    await tester.pump();
    expect(own.records, isEmpty);
    s.saver.stop();
  });

  test('a deleted chat is written again only once the person says something in it', () async {
    final first = [user('a1', 'gone')];
    final s = _Screen(store)..show(view(a, first, running: true));
    await pumpEventQueue();
    await s.saver.forget(a);
    // The run it had goes on: its answer brings nothing back.
    s.show(view(a, [...first, answer('a2', 'late')], running: true));
    s.show(view(a, [...first, answer('a2', 'late')]));
    await s.saver.saveNow();
    expect(await store.get(a), isNull);
    s.show(view(a, [...first, answer('a2', 'late'), user('a3', 'again')]));
    await s.saver.saveNow();
    expect(await contents(a), ['gone', 'late', 'again']);
  });

  test('a deleted chat drawn again as it was is written once the person says more', () async {
    final first = [user('a1', 'gone')];
    final s = _Screen(store)..show(view(a, first));
    await pumpEventQueue();
    await s.saver.forget(a);
    // The very transcript that was saved, drawn again.
    s.show(view(a, first));
    s.show(view(a, [...first, user('a2', 'again')]));
    await pumpEventQueue();
    expect(await contents(a), ['gone', 'again']);
  });

  // A run builds the person's message anew as it starts (`run.start`): the same words, a new
  // object.
  List<Json> starting(String id) => [
    {'id': '$id-q', 'role': 'user', 'content': 'ask', 'runId': 'r'},
    {'id': '$id-a', 'role': 'assistant', 'content': '', 'pending': true, 'runId': 'r'},
  ];

  for (final shown in [true, false]) {
    test('a deleted chat ${shown ? 'on screen' : 'answered unseen'} is not brought back as its '
        'run starts', () async {
      final s = _Screen(store);
      void say(List<Json> messages, {bool running = true}) {
        final next = view(shown ? a : b, messages, running: running);
        shown ? s.show(next) : s.saver.update(next);
      }

      say(starting('x'));
      await pumpEventQueue();
      await s.saver.forget(shown ? a : b);
      say(starting('x'));
      say(starting('x'));
      await pumpEventQueue();
      expect(await store.get(shown ? a : b), isNull);
      say([starting('x').first, answer('x-a', 'late')], running: false);
      await s.saver.saveNow();
      await pumpEventQueue();
      expect(await store.get(shown ? a : b), isNull, reason: 'nor by its end');
      s.saver.stop();
    });
  }

  test('words said after a deletion bring the chat back, also as their run starts', () async {
    final s = _Screen(store);
    s.saver.update(view(b, starting('x'), running: true));
    await pumpEventQueue();
    await s.saver.forget(b);
    // Sent into it since: another run.
    List<Json> more() => [
      ...starting('x'),
      {'id': 'n-q', 'role': 'user', 'content': 'and now', 'runId': 'n'},
    ];
    s.saver.update(view(b, starting('x'), running: true));
    s.saver.update(view(b, more(), running: true));
    s.saver.update(view(b, more()));
    await pumpEventQueue();
    expect(await contents(b), ['ask', '', 'and now']);
    s.saver.stop();
  });

  testWidgets('frozen, nothing is written - a draft that was scheduled neither', (tester) async {
    final own = _Own();
    final s = _Screen(own, drafts: const Duration(seconds: 3));
    final said = [user('a1', 'hello'), answer('a2', '')];
    s.show(view(a, said, running: true));
    await tester.pump();
    // Words alone: a draft is due in three seconds.
    s.show(view(a, [said.first, answer('a2', 'Hel')], running: true));
    final thaw = s.saver.freeze();
    s.show(view(a, [said.first, answer('a2', 'Hello')]));
    s.saver.update(view(b, [user('b1', 'hidden')]));
    unawaited(s.saver.leave());
    unawaited(s.saver.saveNow());
    await tester.pump(const Duration(minutes: 1));
    expect(own.calls, ['save:$a'], reason: 'the one made before');
    // Taken back: what was not written is.
    thaw();
    await tester.pump();
    expect(own.records[a]!.messages.last['content'], 'Hello');
    expect(own.records[b]!.messages.single['content'], 'hidden');
    s.saver.stop();
  });

  test('a chat left while frozen is written once taken back', () async {
    final s = _Screen(store)..show(view(a, [user('a1', 'one')], running: true));
    await pumpEventQueue();
    final thaw = s.saver.freeze();
    s.shown = view(a, [user('a1', 'one'), answer('a2', 'the rest')], running: true);
    await s.saver.leave();
    s.shown = view(b, const []);
    s.saver.read();
    expect(await contents(a), ['one']);
    thaw();
    await pumpEventQueue();
    expect(await contents(a), ['one', 'the rest']);
  });

  test('a failed save is still reported once frozen, and not tried', () async {
    var failing = true;
    failSaves(() => failing);
    final s = _Screen(store)..show(view(a, [user('a1', 'kept')]));
    await pumpEventQueue();
    s.saver.freeze();
    failing = false;
    expect(await s.saver.retryAll(), isFalse);
    expect(s.saver.unsaved, [a]);
    expect(await store.get(a), isNull);
    s.saver.stop();
  });

  testWidgets('a draft is written while the answer is, and only when drafts are asked for', (
    tester,
  ) async {
    final own = _Own();
    final quiet = _Own();
    final s = _Screen(own, drafts: const Duration(seconds: 3));
    final t = _Screen(quiet);
    final said = [user('a1', 'hello'), answer('a2', '')];
    for (final screen in [s, t]) {
      screen.show(view(a, said, running: true));
    }
    await tester.pump();
    for (final screen in [s, t]) {
      screen.show(view(a, [said.first, answer('a2', 'Hel')], running: true));
    }
    await tester.pump(const Duration(seconds: 2));
    expect(own.records[a]!.messages.last['content'], '');
    await tester.pump(const Duration(seconds: 1));
    expect(own.records[a]!.messages.last['content'], 'Hel');
    await tester.pump(const Duration(minutes: 1));
    expect(own.calls, hasLength(2), reason: 'nothing changed: nothing more is written');
    expect(quiet.calls, hasLength(1));
    // A chat not on screen drafts too.
    final other = [user('b1', 'hidden'), answer('b2', '')];
    s.saver.update(view(b, other, running: true));
    await tester.pump();
    s.saver.update(view(b, [other.first, answer('b2', 'Hid')], running: true));
    await tester.pump(const Duration(seconds: 3));
    expect(own.records[b]!.messages.last['content'], 'Hid');
    s.saver.stop();
    t.saver.stop();
    // Stopped: no draft and no retry is scheduled.
    s.saver.update(view(b, [other.first, answer('b2', 'Hidden')], running: true));
    own.failing = true;
    s.saver.update(view(b, [other.first, answer('b2', 'Hidden.')]));
    await tester.pump();
    expect(s.errors, hasLength(1));
  });

  test("another window's turns in a chat not on screen are kept", () async {
    final s = _Screen(store);
    final mine = [user('a1', 'mine')];
    s.saver.update(view(a, mine));
    await pumpEventQueue();
    final other = window();
    final seen = (await other.get(a))!;
    await other.save(a, [...seen.messages, user('z1', 'from the other window')]);
    s.saver.update(view(a, [...mine, answer('a2', 'my answer')]));
    await pumpEventQueue();
    expect(
      await contents(a, window()),
      unorderedEquals(['mine', 'from the other window', 'my answer']),
    );
    expect(s.merges, hasLength(1));
    expect(s.errors, isEmpty);
  });

  // ── one chat's writes go in the order they were asked ──────────────────────

  final two = [user('a1', 'one'), answer('a2', 'two')];
  final four = [...two, user('a3', 'three'), answer('a4', 'four')];
  const all = ['one', 'two', 'three', 'four'];

  /// The saves of the ports' store, the [n]th answered by `scripted[n]`.
  void script(Map<int, Future<Object?> Function(String, Map<String, Object?>)> scripted) {
    var saves = 0;
    backend.interceptor = (op, args) =>
        op == 'messages.saveChat' ? scripted[++saves]?.call(op, args) : null;
  }

  Future<Object?> full(String op, Map<String, Object?> args) =>
      Future.error(StorageError('invalid_argument', 'the disk is full'));
  Future<Object?> Function(String, Map<String, Object?>) after(
    Completer<void> gate, {
    bool fails = false,
  }) =>
      (op, args) => gate.future.then((_) => fails ? full(op, args) : backend.store.call(op, args));

  for (final fails in [false, true]) {
    test(
      'a retry never writes an older chat over a newer save (${fails ? 'which fails' : ''})',
      () async {
        final gate = Completer<void>();
        script({1: full, 2: after(gate, fails: fails)});
        final s = _Screen(store)..show(view(a, two));
        await pumpEventQueue();
        // The newer save is under way when the retry comes.
        s.show(view(a, four));
        await pumpEventQueue();
        unawaited(s.saver.retry(a));
        await pumpEventQueue();
        gate.complete();
        await pumpEventQueue();
        expect(await contents(a), all);
        expect(s.saver.unsaved, isEmpty);
        s.saver.stop();
      },
    );
  }

  test('a retry that is reading the list writes nothing older than what was asked since', () async {
    final gate = Completer<void>(), list = Completer<void>();
    script({2: full, 3: after(gate)});
    final s = _Screen(store)..show(view(a, [two.first]));
    await pumpEventQueue();
    s.show(view(a, two));
    await pumpEventQueue();
    expect(s.saver.unsaved, [a]);
    final saves = backend.interceptor!;
    backend.interceptor = (op, args) => op == 'chats.list'
        ? list.future.then((_) => backend.store.call(op, args))
        : saves(op, args);
    unawaited(s.saver.retry(a));
    await pumpEventQueue();
    s.show(view(a, four));
    await pumpEventQueue();
    list.complete();
    await pumpEventQueue();
    gate.complete();
    await pumpEventQueue();
    expect(await contents(a), all);
    expect(s.saver.unsaved, isEmpty);
    s.saver.stop();
  });

  test('a newer save that fails while a retry reads the list is what stays held', () async {
    final list = Completer<void>();
    script({2: full, 3: full, 4: full});
    final s = _Screen(store)..show(view(a, [two.first]));
    await pumpEventQueue();
    s.show(view(a, two));
    await pumpEventQueue();
    final saves = backend.interceptor!;
    backend.interceptor = (op, args) => op == 'chats.list'
        ? list.future.then((_) => backend.store.call(op, args))
        : saves(op, args);
    unawaited(s.saver.retry(a));
    await pumpEventQueue();
    s.show(view(a, four));
    await pumpEventQueue();
    list.complete();
    await pumpEventQueue();
    expect(s.saver.held(a)!.messages, four);
    s.saver.stop();
  });

  test('a retry sends the chat as it shows now, not as it was held', () async {
    final own = _Own()..failing = true;
    final s = _Screen(own)..show(view(a, [two.first]));
    await pumpEventQueue();
    own.failing = false;
    // Changed, and not handed over yet.
    s.shown = view(a, four);
    await s.saver.retry(a);
    expect(own.records[a]!.messages, four);
    expect(own.saves, 2);
    s.saver.stop();
  });

  test('a retry leaves a chat whose run goes on to the run', () async {
    final own = _Own()..failing = true;
    final s = _Screen(own)..show(view(a, two, running: true));
    await pumpEventQueue();
    await s.saver.retry(a);
    expect(own.saves, 1);
    expect(s.saver.unsaved, [a]);
    s.saver.stop();
  });

  test('a held chat that was deleted elsewhere is not written again', () async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, [two.first]));
    await pumpEventQueue();
    own.failing = true;
    s.show(view(a, two));
    await pumpEventQueue();
    own.records.remove(a);
    own.failing = false;
    await s.saver.retry(a);
    expect(own.records, isEmpty);
    expect(s.saver.unsaved, isEmpty);
    expect(own.saves, 2);
    s.saver.stop();
  });

  test('behind a write under way only the latest waits', () async {
    final gate = Completer<void>();
    final own = _Own()..next.add(gate);
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    s.show(view(a, four));
    await pumpEventQueue();
    expect(own.saves, 1);
    gate.complete();
    await pumpEventQueue();
    expect(own.saves, 2);
    expect(own.records[a]!.messages, four);
  });

  test('a write that waits its turn is not made once frozen, and is after a thaw', () async {
    final gate = Completer<void>();
    final own = _Own()..next.add(gate);
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    final thaw = s.saver.freeze();
    gate.complete();
    await pumpEventQueue();
    expect(own.saves, 1);
    thaw();
    await pumpEventQueue();
    expect(own.records[a]!.messages, two);
    s.saver.stop();
  });

  test('what waits for its turn is asked of the history when the view goes', () async {
    final gate = Completer<void>();
    final own = _Own()..next.add(gate);
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    s.saver.stop();
    // Asked at once, so that anything asked of the history afterwards (a wipe) comes after it.
    expect(own.saves, 2);
    await pumpEventQueue();
    // The older one fails after the newer one landed: it is not held, so never written over it.
    gate.completeError(StateError('the disk is full'));
    await pumpEventQueue();
    expect(s.errors, hasLength(1));
    s.saver.start();
    await s.saver.retryAll();
    expect(own.saves, 2);
    expect(own.records[a]!.messages, two);
    s.saver.stop();
  });

  testWidgets('saveNow says no while a write is still under way', (tester) async {
    final own = _Own()..next.add(Completer<void>());
    final s = _Screen(own)..show(view(a, [two.first]));
    bool? said;
    unawaited(s.saver.saveNow().then((v) => said = v));
    await tester.pump(const Duration(seconds: 10));
    expect(said, isFalse);
    s.saver.stop();
  });

  // ── a history that does not answer ─────────────────────────────────────────

  testWidgets('a write the history does not answer fails, and the next one goes', (tester) async {
    final own = _Own()..next.add(Completer<void>());
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    await tester.pump(const Duration(seconds: 3));
    expect(own.saves, 1);
    await tester.pump(const Duration(seconds: 2));
    expect(s.errors.single, isA<TimeoutException>());
    expect(own.saves, 2);
    expect(own.records[a]!.messages, two);
    expect(s.saver.unsaved, isEmpty);
    s.saver.stop();
  });

  testWidgets('a write the history does not answer is held, and tried again', (tester) async {
    final own = _Own()..next.add(Completer<void>());
    final s = _Screen(own)..show(view(a, [two.first]));
    await tester.pump(const Duration(seconds: 5));
    expect(s.errors.single, isA<TimeoutException>());
    expect(s.saver.unsaved, [a]);
    expect(s.saver.held(a)!.messages, [two.first]);
    await tester.pump(const Duration(seconds: 5));
    expect(own.records[a]!.messages, [two.first]);
    expect(s.saver.unsaved, isEmpty);
    s.saver.stop();
  });

  testWidgets('a write that lands after a newer one is followed by that one again', (tester) async {
    final first = Completer<void>();
    final own = _Own()..next.add(first);
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    await tester.pump(const Duration(seconds: 5));
    expect(own.records[a]!.messages, two);
    first.complete();
    await tester.pump();
    expect(own.saves, 3);
    expect(own.records[a]!.messages, two);
    s.saver.stop();
  });

  testWidgets('a late write is not followed while the newer one is still to land', (tester) async {
    final first = Completer<void>(), second = Completer<void>();
    final own = _Own()..next.addAll([first, second]);
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    await tester.pump(const Duration(seconds: 5));
    first.complete();
    await tester.pump();
    second.complete();
    await tester.pump();
    expect(own.saves, 2);
    expect(own.records[a]!.messages, two);
    s.saver.stop();
  });

  testWidgets('a write that lands late saves what its retry was to save', (tester) async {
    final first = Completer<void>();
    final own = _Own()..next.addAll([first, Completer<void>()]);
    final s = _Screen(own)..show(view(a, [two.first]));
    for (var i = 0; i < 3; i++) {
      await tester.pump(const Duration(seconds: 5));
    }
    expect(own.saves, 2, reason: 'the retry, given up too');
    first.complete();
    await tester.pump();
    expect(s.saver.unsaved, isEmpty);
    expect(own.saves, 2, reason: 'it is saved: nothing is sent again');
    s.saver.stop();
  });

  testWidgets('a late write over a newer one during a delete leaves no record', (tester) async {
    final first = Completer<void>(), delete = Completer<void>();
    final own = _Own()
      ..next.add(first)
      ..deleteGate = delete;
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    await tester.pump(const Duration(seconds: 5));
    unawaited(s.saver.forget(a));
    await tester.pump();
    first.complete();
    await tester.pump();
    delete.complete();
    await tester.pump();
    expect(own.records, isEmpty);
    s.saver.stop();
  });

  testWidgets('a late write does not drop what failed after it', (tester) async {
    final first = Completer<void>(), second = Completer<void>();
    final own = _Own()..next.addAll([first, second]);
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    await tester.pump(const Duration(seconds: 5));
    second.completeError(StateError('the disk is full'));
    await tester.pump();
    first.complete();
    await tester.pump();
    expect(s.saver.unsaved, [a]);
    expect(s.saver.held(a)!.messages, two);
    s.saver.stop();
  });

  testWidgets('why a write given up failed is told, unless a newer one was sent', (tester) async {
    for (final newer in [false, true]) {
      final first = Completer<void>();
      final own = _Own()..next.add(first);
      final s = _Screen(own)..show(view(a, [two.first]));
      if (newer) s.show(view(a, two));
      await tester.pump(const Duration(seconds: 5));
      first.completeError(StateError('the disk is full'));
      await tester.pump();
      expect(s.errors, [isA<TimeoutException>(), if (!newer) isStateError]);
      s.saver.stop();
    }
  });

  testWidgets('a list that does not answer holds no write back', (tester) async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, [two.first]));
    await tester.pump();
    own.failing = true;
    s.show(view(a, two));
    await tester.pump();
    own.failing = false;
    own.listGate = Completer<void>();
    unawaited(s.saver.retry(a));
    await tester.pump();
    s.show(view(a, four));
    await tester.pump(const Duration(seconds: 5));
    expect(own.records[a]!.messages, four);
    expect(s.errors.last, isA<TimeoutException>());
    s.saver.stop();
  });

  for (final hangs in ['list', 'delete']) {
    testWidgets('a delete ends though the $hangs of a late write does not answer', (tester) async {
      final save = Completer<void>(), delete = Completer<void>();
      final own = _Own()
        ..next.add(save)
        ..deleteGate = delete;
      final s = _Screen(own)..show(view(a, [two.first]));
      var over = false;
      unawaited(s.saver.forget(a).then((_) => over = true));
      await tester.pump(const Duration(seconds: 5));
      save.complete();
      await tester.pump();
      // What takes the late write back asks the history again.
      if (hangs == 'list') own.listGate = Completer<void>();
      if (hangs == 'delete') own.deleteGate = Completer<void>();
      delete.complete();
      await tester.pump(const Duration(seconds: 5));
      expect(over, isTrue);
      s.saver.stop();
    });
  }

  // ── what is kept ───────────────────────────────────────────────────────────

  test('a deleted chat keeps no message alive', () async {
    final s = _Screen(_Own());
    Future<WeakReference<Json>> deleted() async {
      final message = user('a1', 'gone');
      s.show(view(a, [message]));
      await pumpEventQueue();
      await s.saver.forget(a);
      // Its view still holds it, and hands it over once more.
      s.show(view(a, [message]));
      return WeakReference(message);
    }

    final message = await deleted();
    s.show(view(b, [user('b1', 'another')]));
    await pumpEventQueue();
    await collect();
    expect(message.target, isNull);
  });

  testWidgets('what orders the writes of a chat is let go once they are answered', (tester) async {
    final gate = Completer<void>();
    final own = _Own();
    final s = _Screen(own)..show(view(a, [two.first]));
    await tester.pump();
    expect(s.saver.ordering, isEmpty, reason: 'a write answered');
    unawaited(s.saver.forget(a));
    await tester.pump();
    expect(s.saver.ordering, isEmpty, reason: 'a chat deleted');
    own.next.add(gate);
    s.show(view(b, [user('b1', 'slow')]));
    await tester.pump(const Duration(seconds: 5));
    expect(s.saver.ordering, {b}, reason: 'given up, and it may still land');
    gate.complete();
    await tester.pump();
    expect(s.saver.ordering, isEmpty);
    s.saver.stop();
  });

  testWidgets('a write that lands during a delete that fails is let go', (tester) async {
    final save = Completer<void>(), delete = Completer<void>();
    final own = _Own()
      ..next.add(save)
      ..deleteGate = delete;
    final s = _Screen(own)..show(view(a, [two.first]));
    unawaited(s.saver.forget(a).catchError((Object _) {}));
    await tester.pump(const Duration(seconds: 5));
    save.complete();
    await tester.pump();
    delete.completeError(StateError('the store is busy'));
    await tester.pump();
    expect(s.saver.ordering, isEmpty);
    s.saver.stop();
  });

  // ── a write that lands after its chat was deleted ──────────────────────────

  testWidgets('a late write is deleted again, and what was said since is kept', (tester) async {
    final gate = Completer<void>();
    final own = _Own()..next.add(gate);
    final s = _Screen(own)..show(view(a, [two.first]));
    unawaited(s.saver.forget(a));
    await tester.pump(const Duration(seconds: 5));
    s.show(view(a, [two.first]));
    // Said anew in the deleted chat: it is written again.
    s.show(view(a, [two.first, user('a3', 'again')]));
    await tester.pump();
    gate.complete();
    await tester.pump();
    expect(
      [for (final m in own.records[a]?.messages ?? const <Json>[]) m['content']],
      ['one', 'again'],
    );
    s.saver.stop();
  });

  testWidgets('a late write does not delete a chat another window made again', (tester) async {
    final gate = Completer<void>();
    final own = _Own()
      ..next.add(gate)
      ..merging = true;
    final s = _Screen(own)..show(view(a, [two.first]));
    unawaited(s.saver.forget(a));
    await tester.pump(const Duration(seconds: 5));
    own.records[a] = ChatRecord(
      id: a,
      title: 'Elsewhere',
      createdAt: 3,
      updatedAt: 4,
      messages: [user('z1', 'made again elsewhere')],
    );
    gate.complete();
    await tester.pump();
    expect(
      [for (final m in own.records[a]?.messages ?? const <Json>[]) m['content']],
      ['made again elsewhere', 'one'],
    );
    s.saver.stop();
  });

  testWidgets('a chat made again while its delete is under way is not deleted again', (
    tester,
  ) async {
    final save = Completer<void>(), delete = Completer<void>();
    final own = _Own()
      ..next.add(save)
      ..deleteGate = delete;
    final s = _Screen(own)..show(view(a, [two.first]));
    unawaited(s.saver.forget(a));
    await tester.pump(const Duration(seconds: 5));
    save.complete();
    await tester.pump();
    own.records[a] = ChatRecord(
      id: a,
      title: 'Elsewhere',
      createdAt: 3,
      updatedAt: 4,
      messages: [user('z1', 'made again elsewhere')],
    );
    delete.complete();
    await tester.pump();
    expect(own.records[a]?.title, 'Elsewhere');
    s.saver.stop();
  });

  for (final fails in [false, true]) {
    testWidgets('a write whose turn comes during a delete waits for how it ends '
        '(${fails ? 'failed' : 'deleted'})', (tester) async {
      final delete = Completer<void>();
      final own = _Own()
        ..failing = true
        ..deleteGate = delete;
      final s = _Screen(own)..show(view(a, [two.first]));
      await tester.pump();
      own.failing = false;
      Object? refused;
      unawaited(s.saver.forget(a).catchError((Object e) => refused = e));
      unawaited(s.saver.retry(a));
      await tester.pump();
      expect(own.saves, 1, reason: 'not while it is under way');
      fails ? delete.completeError(StateError('busy')) : delete.complete();
      await tester.pump();
      await tester.pump();
      if (fails) {
        expect(refused, isStateError);
        expect(own.records[a]!.messages, [two.first]);
      } else {
        expect(own.saves, 1);
        expect(own.records, isEmpty);
      }
      s.saver.stop();
    });
  }

  testWidgets('a write queued behind a stuck one when its chat is deleted leaves no record', (
    tester,
  ) async {
    final save = Completer<void>(), delete = Completer<void>();
    final own = _Own()
      ..next.add(save)
      ..deleteGate = delete;
    final s = _Screen(own)..show(view(a, [two.first]));
    s.show(view(a, two));
    unawaited(s.saver.forget(a));
    // The stuck write is given up and the queued one goes, as the delete stops waiting.
    await tester.pump(const Duration(seconds: 5));
    delete.complete();
    await tester.pump();
    expect(own.records, isEmpty);
    save.complete();
    await tester.pump();
    expect(own.records, isEmpty);
    s.saver.stop();
  });

  // ── another history ────────────────────────────────────────────────────────

  test('a write that lands after the history changed says nothing of the new one', () async {
    final gate = Completer<void>();
    final one = _Own()..next.add(gate);
    final other = _Own();
    final s = _Screen(one)..show(view(a, [two.first]));
    s.saver.use(other);
    gate.complete();
    await pumpEventQueue();
    other.failing = true;
    s.show(view(a, two));
    await pumpEventQueue();
    other.failing = false;
    expect(await s.saver.retryAll(), isTrue);
    expect(other.records[a]?.messages, two);
    expect(one.records[a]!.messages, [two.first]);
    s.saver.stop();
  });

  test('a merge of the history before is not shown in the new one', () async {
    final gate = Completer<void>();
    final one = _Own()
      ..merging = true
      ..records[a] = ChatRecord(
        id: a,
        title: 'there',
        createdAt: 1,
        updatedAt: 1,
        messages: [user('z1', 'from another window')],
      )
      ..next.add(gate);
    final s = _Screen(one)..show(view(a, [two.first]));
    s.saver.use(_Own());
    gate.complete();
    await pumpEventQueue();
    expect(one.records[a]!.messages, hasLength(2));
    expect(s.merges, isEmpty);
    s.saver.stop();
  });

  test('what was not written while frozen is not written into another history', () async {
    final one = _Own();
    final other = _Own();
    final s = _Screen(one)..show(view(a, [two.first]));
    await pumpEventQueue();
    final thaw = s.saver.freeze();
    s.show(view(a, two));
    s.saver.use(other);
    s.show(view(b, const []));
    thaw();
    await pumpEventQueue();
    expect(other.calls, isEmpty);
    expect(one.saves, 1);
    s.saver.stop();
  });

  test('a retry whose turn comes under another history waits for its own', () async {
    final gate = Completer<void>();
    final own = _Own()..failing = true;
    final s = _Screen(own)..show(view(a, [two.first]));
    await pumpEventQueue();
    own.failing = false;
    own.next.add(gate);
    s.show(view(a, two));
    unawaited(s.saver.retry(a));
    s.saver.use(_Own());
    gate.completeError(StateError('the disk is full'));
    await pumpEventQueue();
    expect(own.saves, 2);
    expect(own.records, isEmpty);
    s.saver.stop();
  });

  test('a retry that was reading the list when the history changed writes nothing', () async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, [two.first]));
    await pumpEventQueue();
    own.failing = true;
    s.show(view(a, two));
    await pumpEventQueue();
    own.failing = false;
    final list = own.listGate = Completer<void>();
    unawaited(s.saver.retry(a));
    await pumpEventQueue();
    s.saver.use(_Own());
    list.complete();
    await pumpEventQueue();
    expect(own.saves, 2);
    expect(own.records[a]!.messages, [two.first]);
    s.saver.stop();
  });

  test('what could not be saved stays with its history, and is tried when it is back', () async {
    final one = _Own()..failing = true;
    final other = _Own();
    final s = _Screen(one)..show(view(a, [two.first]));
    await pumpEventQueue();
    one.failing = false;
    for (final away in <ChatHistory?>[null, other]) {
      s.saver.use(away);
      await pumpEventQueue();
      expect(s.saver.unsaved, isEmpty);
      expect(s.saver.held(a), isNull);
      expect(await s.saver.retryAll(), isTrue);
      expect(other.calls, isEmpty);
      expect(one.saves, 1);
    }
    s.show(view(b, const []));
    s.saver.use(one);
    await pumpEventQueue();
    expect(one.records[a]?.messages, [two.first]);
    expect(s.saver.unsaved, isEmpty);
    s.saver.stop();
  });

  // ── a delete that fails ────────────────────────────────────────────────────

  test('a change made while a delete was under way is written once it fails', () async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, two, running: true));
    await pumpEventQueue();
    final gate = own.deleteGate = Completer<void>();
    final done = expectLater(s.saver.forget(a), throwsStateError);
    await pumpEventQueue();
    // A new message while the run goes: the kind of change that is written at once.
    s.show(view(a, [...two, user('a3', 'three')], running: true));
    gate.completeError(StateError('the store is busy'));
    await done;
    await pumpEventQueue();
    expect(own.records[a]?.messages, hasLength(3));
    s.saver.stop();
  });

  test('a chat left while its delete was failing is still written', () async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, two, running: true));
    await pumpEventQueue();
    final gate = own.deleteGate = Completer<void>();
    final done = expectLater(s.saver.forget(a), throwsStateError);
    await pumpEventQueue();
    s.show(view(a, [...two, user('a3', 'three')], running: true));
    // Another chat opened while the delete is still under way.
    unawaited(s.saver.leave());
    s.show(view(b, [user('b1', 'elsewhere')]));
    gate.completeError(StateError('the store is busy'));
    await done;
    await pumpEventQueue();
    expect(own.records[a]?.messages, hasLength(3));
    // It was not taken for followed: nothing of it is kept once written.
    expect(s.saver.kept, [b]);
    s.saver.stop();
  });

  test('a chat left while it was deleted stays deleted', () async {
    final own = _Own();
    final s = _Screen(own)..show(view(a, two, running: true));
    await pumpEventQueue();
    final gate = own.deleteGate = Completer<void>();
    final done = s.saver.forget(a);
    await pumpEventQueue();
    s.show(view(a, [...two, user('a3', 'three')], running: true));
    unawaited(s.saver.leave());
    s.show(view(b, [user('b1', 'elsewhere')]));
    gate.complete();
    await done;
    await pumpEventQueue();
    expect(own.records[a], isNull);
    s.saver.stop();
  });

  test('a chat opened again while frozen is what was left, and written at the thaw', () async {
    final s = _Screen(store)..show(view(a, [two.first]));
    await pumpEventQueue();
    final thaw = s.saver.freeze();
    s.show(view(a, two));
    unawaited(s.saver.leave());
    s.show(view(b, const []));
    await pumpEventQueue();
    // What the chat view opens: what was left, not the older one that is stored.
    final left = s.saver.held(a);
    expect([for (final m in left!.messages) m['content']], ['one', 'two']);
    // It shows it as a chat read, as `AgentChat` does with what it opens.
    s.shown = view(a, left.messages);
    s.saver.read();
    thaw();
    await pumpEventQueue();
    expect(await contents(a), ['one', 'two']);
    expect(s.saver.held(a), isNull);
  });

  test('a chat missed while frozen is dated once, not each time it is asked for', () async {
    final s = _Screen(store)..show(view(a, [two.first]));
    await pumpEventQueue();
    final thaw = s.saver.freeze();
    s.show(view(a, two));
    unawaited(s.saver.leave());
    s.show(view(b, const []));
    await pumpEventQueue();
    // The list's row of it, and the search's stamp of what it read, must not move by themselves.
    final first = s.saver.held(a)!.updatedAt;
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(s.saver.held(a)!.updatedAt, first);
    thaw();
    await pumpEventQueue();
    s.saver.stop();
  });

  // ── what is kept of chats ──────────────────────────────────────────────────

  test('a chat that was left and is saved is let go', () async {
    final s = _Screen(store)..show(view(a, [user('a1', 'one')]));
    await pumpEventQueue();
    s.show(view(b, [user('b1', 'two')]));
    await pumpEventQueue();
    expect(s.saver.kept, [b]);
    // One whose changes are handed over stays until the host lets go of it.
    s.saver.update(view(a, two));
    await pumpEventQueue();
    s.show(view(d, [user('d1', 'three')]));
    await pumpEventQueue();
    expect(s.saver.kept, unorderedEquals([a, d]));
    s.saver.release(a);
    expect(s.saver.kept, [d]);
  });

  testWidgets('a chat view built again does not write an unchanged chat', (tester) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final own = _Own();
    final c = _SessionController();
    Widget chat() => MaterialApp(
      home: Scaffold(
        body: AgentChat(controller: c, history: own),
      ),
    );
    await tester.pumpWidget(chat());
    await settle(tester);
    c.events([
      {'type': 'run.start', 'goal': 'A question'},
    ]);
    await settle(tester);
    final saves = own.saves;
    expect(saves, greaterThan(0));
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    await tester.pumpWidget(chat());
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('history-new')));
    await settle(tester);
    expect(own.saves, saves);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
  });

  testWidgets('a chat view built again writes a chat whose save had failed', (tester) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final own = _Own()..failing = true;
    final c = _SessionController();
    Widget chat() => MaterialApp(
      home: Scaffold(
        body: AgentChat(controller: c, history: own),
      ),
    );
    await tester.pumpWidget(chat());
    await settle(tester);
    c.events([
      {'type': 'run.start', 'goal': 'A question'},
    ]);
    await settle(tester);
    expect(tester.takeException(), isStateError);
    final id = c.session;
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    own.failing = false;
    await tester.pumpWidget(chat());
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('history-new')));
    await settle(tester);
    expect(own.records[id]?.messages.first['content'], 'A question');
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    c.dispose();
  });

  // ── a chat that could not be saved ─────────────────────────────────────────

  // A search result opens its chat as the row does: the chat left is written first, and one that
  // could not be saved is tried again and shown as this app has it, not as it is stored.
  for (final way in ['row', 'id', 'search']) {
    for (final saved in [false, true]) {
      testWidgets('AgentChat: a ${saved ? 'saved' : 'new'} chat that could not be saved is reached '
          'once left, and opening it by its $way tries again', (tester) async {
        tester.view.physicalSize = const Size(1280, 800) * 2;
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        var failing = false;
        failSaves(() => failing);
        final c = _SessionController();
        Widget chat([String? chatId]) => MaterialApp(
          home: Scaffold(
            body: AgentChat(controller: c, history: store, chatId: chatId),
          ),
        );
        await tester.pumpWidget(chat());
        await settle(tester);
        if (saved) {
          c.events([
            {'type': 'run.start', 'goal': 'Saved first'},
          ]);
          await settle(tester);
        }
        failing = true;
        c.events([
          {'type': 'run.start', 'goal': 'Kept only here'},
        ]);
        await settle(tester);
        expect(tester.takeException(), isNotNull);
        final id = c.session;
        await tester.tap(find.byKey(const ValueKey('history-new')));
        await settle(tester);
        expect(c.session, isNot(id));
        expect(find.byKey(ValueKey('history-$id')), findsOneWidget);
        failing = false;
        switch (way) {
          case 'id':
            await tester.pumpWidget(chat(id));
          case 'search':
            // The stored chat is found by its title: the search reads the history.
            final field = find.byKey(const ValueKey('chat-search'));
            await tester.tap(field);
            await tester.enterText(field, saved ? 'Saved first' : 'Kept only');
            for (var i = 0; i < 4; i++) {
              await settle(tester);
            }
            await tester.tap(find.byKey(ValueKey('chat-result-$id')));
          default:
            await tester.tap(find.byKey(ValueKey('history-$id')));
        }
        await settle(tester);
        expect(c.session, id);
        expect(jsonEncode(c.value.json['messages']), contains('Kept only here'));
        expect(await stored(tester, id), contains('Kept only here'));
        await tester.pumpWidget(const SizedBox());
        await settle(tester);
        c.dispose();
      });
    }
  }
}
