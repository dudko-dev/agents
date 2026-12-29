// `ChatSaver` on the history over the storage ports (`PortChatStore` on the real SQLite backend):
// the one writer of chats, for the chat on screen and any other. `AgentChat` saving through it is
// held here and by `chat_binding_test.dart` and `chat_ports_test.dart`.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/store/chat_saver.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/sqlite_backend.dart';

const a = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
const b = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';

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

/// A history that is not the ports': its writes wait or fail when told.
class _Own implements ChatHistory {
  final records = <String, ChatRecord>{};
  Completer<void>? gate;

  /// Holds a delete after the record is gone.
  Completer<void>? deleteGate;
  bool failing = false;
  final calls = <String>[];

  @override
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  }) async {
    calls.add('save:$id');
    final held = gate;
    if (held != null) await held.future;
    if (failing) throw StateError('the disk is full');
    return records[id] = ChatRecord(
      id: id,
      title: chatTitle(messages),
      createdAt: 1,
      updatedAt: 2,
      messages: messages,
    );
  }

  @override
  Future<void> delete(String id) async {
    calls.add('delete:$id');
    records.remove(id);
    await deleteGate?.future;
  }

  @override
  Future<List<ChatRecord>> list() async => [...records.values];

  @override
  Future<ChatRecord?> get(String id) async => records[id];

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

  testWidgets('AgentChat writes what is unwritten of a run when the chat is closed', (
    tester,
  ) async {
    final c = await midRun(tester);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    expect(await stored(tester, c.session), contains('Half an answer'));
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
}
